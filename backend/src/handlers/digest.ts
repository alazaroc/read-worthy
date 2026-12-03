import {
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from '@aws-sdk/client-cognito-identity-provider';
import { ScanCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { SendEmailCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import {
  DIGEST_SLOT,
  DIGEST_SLOT_HOUR,
  RECOMMENDATION_LABEL,
  TABLE_NAMES,
  selectMonthlyReview,
  selectWeeklyDigest,
  type DigestSlot,
  type MonthlyReview,
  type WeeklyDigest,
  type KnowledgeDocument,
  type Profile,
} from '@app/shared';
import { ddb } from '../lib/dynamo.js';

/**
 * Email digests — EventBridge-scheduled, NOT an API route.
 *
 * One EventBridge rule fires per time SLOT (s0/s8/s16) at its fixed UTC hour
 * (00/08/16) with a detail payload `{ "slot": "s8" }`. Each firing drives TWO
 * independent, separately-opted-in digests that share the same slot/timezone:
 *
 *   WEEKLY  — sent when (digestDay, digestSlot) matches this firing. Body is
 *             the user's favorites plus what's new in the LAST 7 DAYS. A doc
 *             is listed in at most DIGEST_MAX_REPEATS weekly emails, then only
 *             counted (see shared/src/digest.ts).
 *   MONTHLY — sent when it's the LAST day of the month (UTC) and this firing's
 *             slot matches the user's digestSlot. A light review of favorites
 *             and strong recommendations, each with an Archive link. Nothing
 *             is archived automatically and no "backlog" is created.
 *
 * Design choice (user's): the user picks a coarse slot, not an exact hour, so
 * the backend runs at most 3 fixed times a day regardless of users/timezones.
 * The monthly digest reuses the SAME slot/timezone — no extra EventBridge rules
 * and no extra daily runs. A user with nothing to show is skipped (no empty
 * email).
 *
 * SES lives in its own region (DIGEST_SES_REGION, e.g. eu-west-1 where the
 * account is out of the sandbox and playingaws.com is a verified domain),
 * which can differ from the app region.
 */

const cognito = new CognitoIdentityProviderClient({});
const ses = new SESv2Client({ region: process.env.DIGEST_SES_REGION || process.env.AWS_REGION });

const USER_POOL_ID = process.env.COGNITO_USER_POOL_ID ?? '';
// Verified SES sender, e.g. "Read Worthy <no-reply@playingaws.com>".
const DIGEST_FROM = process.env.DIGEST_FROM ?? '';
// Public app URL so the email can deep-link back into the library.
const APP_URL = (process.env.DIGEST_APP_URL ?? '').replace(/\/+$/, '');

type DigestKind = 'weekly' | 'monthly';

interface DigestEvent {
  slot?: DigestSlot;
}

/** Narrow an arbitrary event detail to a known slot, or undefined. */
function resolveSlot(event: DigestEvent): DigestSlot | undefined {
  return event.slot && (DIGEST_SLOT as readonly string[]).includes(event.slot)
    ? event.slot
    : undefined;
}

/** True when `date` is the last day of its month (evaluated in UTC). */
function isLastDayOfMonthUTC(date: Date): boolean {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + 1);
  return next.getUTCMonth() !== date.getUTCMonth();
}

export const handler = async (event: DigestEvent): Promise<{ sent: number; skipped: number }> => {
  const slot = resolveSlot(event);
  if (!slot) {
    console.error(JSON.stringify({ stage: 'digest', error: 'missing_or_invalid_slot', event }));
    return { sent: 0, skipped: 0 };
  }
  if (!DIGEST_FROM) {
    console.error(JSON.stringify({ stage: 'digest', error: 'DIGEST_FROM not configured' }));
    return { sent: 0, skipped: 0 };
  }

  const now = new Date();
  const today = now.getUTCDay(); // 0=Sunday..6=Saturday
  const lastDayOfMonth = isLastDayOfMonthUTC(now);

  console.log(
    JSON.stringify({
      stage: 'digest',
      slot,
      slotHour: DIGEST_SLOT_HOUR[slot],
      utcDay: today,
      lastDayOfMonth,
    })
  );

  let sent = 0;
  let skipped = 0;

  // WEEKLY: users whose chosen (day, slot) matches this firing.
  const weekly = await findRecipients({ digestEnabled: true, day: today, slot });
  for (const profile of weekly) {
    const r = await sendFor(profile, 'weekly');
    if (r) sent += 1;
    else skipped += 1;
  }

  // MONTHLY: only on the last day of the month, users opted in to the monthly
  // digest whose slot matches this firing (day-of-week is irrelevant here).
  if (lastDayOfMonth) {
    const monthly = await findRecipients({ monthlyEnabled: true, slot });
    for (const profile of monthly) {
      const r = await sendFor(profile, 'monthly');
      if (r) sent += 1;
      else skipped += 1;
    }
  }

  console.log(JSON.stringify({ stage: 'digest', slot, sent, skipped }));
  return { sent, skipped };
};

/** Send one digest of the given kind to one profile. Returns true if an email went out. */
async function sendFor(profile: Profile, kind: DigestKind): Promise<boolean> {
  try {
    const docs = await analyzedDocuments(profile.userId);
    if (kind === 'monthly') {
      const review = selectMonthlyReview(docs);
      if (review.items.length === 0) return false; // nothing to review → no email
      const email = await emailForUser(profile.userId);
      if (!email) return false;
      await sendMonthlyEmail(email, review);
      return true;
    }
    const sections = selectWeeklyDigest(docs, Date.now());
    const listed = [...sections.favorites, ...sections.read, ...sections.skim, ...sections.skip];
    if (listed.length === 0) return false; // nothing to send → no empty email
    const email = await emailForUser(profile.userId);
    if (!email) return false;
    await sendWeeklyEmail(email, sections);
    await markSent(listed);
    return true;
  } catch (err) {
    // One user's failure never blocks the rest of the run.
    console.error(
      JSON.stringify({
        stage: 'digest-send',
        kind,
        userId: profile.userId,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return false;
  }
}

/** Profiles opted in to a given digest, matching this firing. Small table → scan. */
async function findRecipients(match: {
  digestEnabled?: true;
  monthlyEnabled?: true;
  day?: number;
  slot: DigestSlot;
}): Promise<Profile[]> {
  const names: Record<string, string> = { '#slot': 'digestSlot' };
  const values: Record<string, unknown> = { ':s': match.slot };
  const filters: string[] = ['#slot = :s'];

  if (match.digestEnabled) {
    names['#on'] = 'digestEnabled';
    values[':on'] = true;
    filters.push('#on = :on');
  }
  if (match.monthlyEnabled) {
    names['#mon'] = 'monthlyDigestEnabled';
    values[':mon'] = true;
    filters.push('#mon = :mon');
  }
  if (match.day !== undefined) {
    names['#day'] = 'digestDay';
    values[':d'] = match.day;
    filters.push('#day = :d');
  }

  const out: Profile[] = [];
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await ddb.send(
      new ScanCommand({
        TableName: TABLE_NAMES.PROFILES,
        FilterExpression: filters.join(' AND '),
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
        ExclusiveStartKey: startKey,
      })
    );
    for (const item of (page.Items ?? []) as Profile[]) out.push(item);
    startKey = page.LastEvaluatedKey as Record<string, unknown> | undefined;
  } while (startKey);
  return out;
}

/** Every document of the owner that has a recommendation (READ/SKIM/SKIP). */
async function analyzedDocuments(ownerId: string): Promise<KnowledgeDocument[]> {
  const docs: KnowledgeDocument[] = [];
  for (const state of ['READ', 'SKIM', 'SKIP'] as const) {
    let startKey: Record<string, unknown> | undefined;
    do {
      const r = await ddb.send(
        new QueryCommand({
          TableName: TABLE_NAMES.DOCUMENTS,
          IndexName: 'byOwnerState',
          KeyConditionExpression: 'ownerId = :o AND begins_with(stateKey, :s)',
          ExpressionAttributeValues: { ':o': ownerId, ':s': `${state}#` },
          ExclusiveStartKey: startKey,
        })
      );
      docs.push(...((r.Items ?? []) as KnowledgeDocument[]));
      startKey = r.LastEvaluatedKey as Record<string, unknown> | undefined;
    } while (startKey);
  }
  return docs;
}

/**
 * Count one more weekly appearance on each listed document. Conditional on the
 * item still existing so a doc deleted meanwhile is not re-created. Does not
 * touch updatedAt (the weekly "new in the last 7 days" window reads it).
 */
async function markSent(docs: KnowledgeDocument[]): Promise<void> {
  await Promise.all(
    docs.map((d) =>
      ddb
        .send(
          new UpdateCommand({
            TableName: TABLE_NAMES.DOCUMENTS,
            Key: { documentId: d.documentId },
            UpdateExpression: 'ADD digestSentCount :one',
            ConditionExpression: 'attribute_exists(documentId)',
            ExpressionAttributeValues: { ':one': 1 },
          })
        )
        .catch((err: unknown) => {
          const name = err instanceof Error ? err.name : '';
          if (name !== 'ConditionalCheckFailedException') throw err;
        })
    )
  );
}

/** Resolve a user's email from Cognito by their sub (the owner id). */
async function emailForUser(sub: string): Promise<string | undefined> {
  if (!USER_POOL_ID) return undefined;
  const r = await cognito.send(
    new ListUsersCommand({
      UserPoolId: USER_POOL_ID,
      Filter: `sub = "${sub}"`,
      Limit: 1,
    })
  );
  const attrs = r.Users?.[0]?.Attributes ?? [];
  return attrs.find((a) => a.Name === 'email')?.Value;
}

/** Minimal HTML escaping for values interpolated into the email body. */
function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const APP_LINK = APP_URL ? `${APP_URL}/app/library` : '';

// User-facing verdict chip per state (color-coded so categories are instantly
// distinguishable in the email, not flat text). Email clients need literal
// inline colors — theme vars do not apply here.
const VERDICT_CHIP: Record<string, { label: string; bg: string; fg: string }> = {
  READ: { label: RECOMMENDATION_LABEL.READ, bg: '#dcfce7', fg: '#166534' },
  SKIM: { label: RECOMMENDATION_LABEL.SKIM, bg: '#fef3c7', fg: '#92400e' },
  SKIP: { label: RECOMMENDATION_LABEL.SKIP, bg: '#f3f4f6', fg: '#4b5563' },
};

function verdictChip(state: string | undefined): string {
  const v = VERDICT_CHIP[state ?? ''] ?? VERDICT_CHIP.SKIP;
  return `<span style="display:inline-block;font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;background:${v.bg};color:${v.fg};">${v.label}</span>`;
}

// Priority (the user-facing name for MKV, 0-100) as a labelled mini-bar: a
// filled proportion + "Priority N/100". Color tracks the same thresholds as the
// web badge (green high / amber medium / gray low) so "how much it matters" is
// legible at a glance instead of an opaque "MKV 82".
function priorityBar(mkv: number | undefined): string {
  if (typeof mkv !== 'number') return '';
  const color = mkv >= 67 ? '#16a34a' : mkv >= 34 ? '#d97706' : '#9ca3af';
  const pct = Math.max(0, Math.min(100, mkv));
  return `
    <div style="margin:4px 0 2px;">
      <span style="font-size:11px;color:#6b7280;font-weight:600;">Priority ${pct}/100</span>
      <div style="height:5px;width:120px;background:#eef0f3;border-radius:3px;margin-top:2px;overflow:hidden;">
        <div style="height:5px;width:${pct}%;background:${color};"></div>
      </div>
    </div>`;
}

/** Deep link into the app's detail page for a document. */
function appDocLink(d: KnowledgeDocument): string {
  return APP_URL ? `${APP_URL}/app/library/${encodeURIComponent(d.documentId)}` : '';
}

/** Deep link that opens the doc in the app AND triggers archive-on-open. */
function appArchiveLink(d: KnowledgeDocument): string {
  const base = appDocLink(d);
  return base ? `${base}?action=archive` : '';
}

// Image cell at a given size. When the doc has a usable https image we show it;
// otherwise we render a neutral "no image" placeholder of the SAME size so rows
// align identically whether or not an image loaded (no ragged left margin). Used
// at 76px for detail rows and 48px for compact (skim/skip) rows.
function thumbCell(d: KnowledgeDocument, size = 76): string {
  const url = esc(d.canonicalUrl || d.rawUrl || '#');
  const img = d.metadata?.imageUrl?.trim();
  const glyph = Math.round(size * 0.4);
  const cellWidth = size + 12;
  const inner =
    img && /^https:\/\//i.test(img)
      ? `<img src="${esc(img)}" width="${size}" height="${size}" alt="" style="width:${size}px;height:${size}px;object-fit:cover;border-radius:8px;display:block;border:1px solid #eee;" />`
      : // Inline SVG "image unavailable" glyph, same footprint as a real thumb.
        `<div style="width:${size}px;height:${size}px;border-radius:8px;border:1px solid #eee;background:#f3f4f6;display:flex;align-items:center;justify-content:center;">
           <svg width="${glyph}" height="${glyph}" viewBox="0 0 24 24" fill="none" stroke="#9ca3af" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
             <rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" />
           </svg>
         </div>`;
  return `<td width="${cellWidth}" valign="top" style="padding:12px 12px 12px 0;"><a href="${url}">${inner}</a></td>`;
}

// Per-item action links: open the original article, open it in the app, and a
// cleanup "Archive" link (opens the app and archives on arrival). Kept small
// and muted so they don't compete with the title.
function actionLinks(d: KnowledgeDocument): string {
  const article = esc(d.canonicalUrl || d.rawUrl || '#');
  const appUrl = esc(appDocLink(d));
  const archiveUrl = esc(appArchiveLink(d));
  const sep = ' <span style="color:#d1d5db;">·</span> ';
  const parts = [`<a href="${article}" style="color:#6366f1;">Open article</a>`];
  if (appUrl) parts.push(`<a href="${appUrl}" style="color:#6366f1;">Open in app</a>`);
  if (archiveUrl) parts.push(`<a href="${archiveUrl}" style="color:#9ca3af;">Archive</a>`);
  return `<div style="font-size:12px;margin-top:8px;">${parts.join(sep)}</div>`;
}

/** Full detail row for a READ / favorite item: a header (thumbnail left, chip +
 * title + priority right) over a FULL-WIDTH body (why / what / claims / links).
 * Keeping the body full-width stops the text being crushed into a narrow column
 * next to the image on phones. */
function detailRow(d: KnowledgeDocument): string {
  const title = esc(d.metadata?.title?.trim() || d.canonicalUrl || d.rawUrl || 'Untitled');
  const url = esc(d.canonicalUrl || d.rawUrl || '#');
  const why = d.explanationUnavailable ? '' : esc((d.explanation ?? '').trim());
  const what = esc((d.extraction?.summary ?? '').trim());
  const claims = (d.extraction?.claims ?? []).slice(0, 5).map((c) => esc(c.trim()));
  return `
    <tr><td style="padding:14px 0;border-bottom:1px solid #eee;">
      <table style="width:100%;border-collapse:collapse;"><tr>
        ${thumbCell(d)}
        <td valign="top" style="padding:0;">
          <div style="margin-bottom:4px;">${verdictChip(d.recommendationState)}</div>
          <a href="${url}" style="font-size:16px;font-weight:600;color:#111;text-decoration:none;">${title}</a>
          ${priorityBar(d.scores?.mkv)}
        </td>
      </tr></table>
      <div style="margin-top:10px;">
        ${why ? `<div style="font-size:13px;color:#555;margin-top:6px;"><strong>Why for you:</strong> ${why}</div>` : ''}
        ${what ? `<div style="font-size:13px;color:#555;margin-top:4px;"><strong>What it says:</strong> ${what}</div>` : ''}
        ${
          claims.length
            ? `<ul style="margin:6px 0 0;padding-left:18px;font-size:13px;color:#555;">${claims
                .map((c) => `<li>${c}</li>`)
                .join('')}</ul>`
            : ''
        }
        ${actionLinks(d)}
      </div>
    </td></tr>`;
}

/** Compact row for SKIM / SKIP items: header (small thumb left, chip + title
 * right) over a full-width note + links. */
function compactRow(d: KnowledgeDocument): string {
  const title = esc(d.metadata?.title?.trim() || d.canonicalUrl || d.rawUrl || 'Untitled');
  const url = esc(d.canonicalUrl || d.rawUrl || '#');
  const why = d.explanationUnavailable ? '' : esc((d.explanation ?? '').trim());
  return `
    <tr><td style="padding:12px 0;border-bottom:1px solid #f1f1f1;">
      <table style="width:100%;border-collapse:collapse;"><tr>
        ${thumbCell(d, 48)}
        <td valign="top" style="padding:0;">
          <div style="margin-bottom:3px;">${verdictChip(d.recommendationState)}</div>
          <a href="${url}" style="font-size:14px;font-weight:600;color:#111;text-decoration:none;">${title}</a>
        </td>
      </tr></table>
      <div style="margin-top:8px;">
        ${why ? `<div style="font-size:12px;color:#777;">${why}</div>` : ''}
        ${actionLinks(d)}
      </div>
    </td></tr>`;
}

// A clear visual divider that opens each category section, so the groups are
// unmistakable in the flat email. Email-client-safe (border on a table cell).
function sectionHtml(heading: string, note: string, rows: string): string {
  if (!rows) return '';
  return `
    <div style="border-top:2px solid #e5e7eb;margin:28px 0 0;padding-top:16px;">
      <h2 style="font-size:15px;color:#111;margin:0 0 2px;font-weight:700;">${heading}</h2>
      ${note ? `<p style="font-size:12px;color:#999;margin:0 0 6px;">${note}</p>` : ''}
      <table style="width:100%;border-collapse:collapse;">${rows}</table>
    </div>`;
}

const OPEN_LIBRARY_BTN = APP_LINK
  ? `<a href="${esc(APP_LINK)}" style="display:inline-block;background:#6366f1;color:#fff;padding:9px 15px;border-radius:8px;text-decoration:none;font-size:13px;font-weight:600;">Open your library</a>`
  : '';

/** Shared email shell: heading, intro, the library button top and bottom, footer. */
function emailShell(heading: string, intro: string, body: string): string {
  const btn = OPEN_LIBRARY_BTN;
  return `<!doctype html><html><body style="margin:0;background:#f6f7f9;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;">
    <div style="max-width:620px;margin:0 auto;padding:24px;">
      <h1 style="font-size:18px;color:#111;margin:0 0 4px;">${heading}</h1>
      <p style="font-size:14px;color:#555;margin:0 0 12px;">${intro}</p>
      ${btn ? `<div style="margin:0 0 4px;">${btn}</div>` : ''}
      ${body}
      ${btn ? `<p style="margin-top:28px;">${btn}</p>` : ''}
      <p style="font-size:12px;color:#999;margin-top:24px;">You can turn this email off in Settings → Notifications.</p>
    </div>
  </body></html>`;
}

const textLine = (d: KnowledgeDocument) =>
  `• ${d.metadata?.title?.trim() || d.canonicalUrl || d.rawUrl}\n  ${d.canonicalUrl || d.rawUrl}`;

async function sendEmail(to: string, subject: string, html: string, text: string): Promise<void> {
  await ses.send(
    new SendEmailCommand({
      FromEmailAddress: DIGEST_FROM,
      Destination: { ToAddresses: [to] },
      Content: {
        Simple: {
          Subject: { Data: subject },
          Body: { Html: { Data: html }, Text: { Data: text } },
        },
      },
    })
  );
}

/** Weekly: favorites + what's new in the last 7 days (each doc at most N times). */
async function sendWeeklyEmail(to: string, sections: WeeklyDigest): Promise<void> {
  // Counts what the email SHOWS as worth the user's time: favorites + READ + SKIM.
  const worthCount = sections.favorites.length + sections.read.length + sections.skim.length;
  const subject = `Your weekly reading — ${worthCount} worth your time`;
  const heading = 'Your weekly reading';
  const intro = `${worthCount} item${worthCount === 1 ? '' : 's'} worth your time — your favorites, plus what's new in the last 7 days.`;

  const favoritesHtml = sectionHtml(
    '★ Your favorites',
    'Your picks — your call beats the AI’s.',
    sections.favorites.map(detailRow).join('')
  );
  const readHtml = sectionHtml('Read', '', sections.read.map(detailRow).join(''));
  const skimHtml = sectionHtml('Skim', '', sections.skim.map(compactRow).join(''));
  // SKIP folded into a <details> so it never pads the body, but is there in
  // case the AI skipped something that's actually for you.
  const skipRows = sections.skip.map(compactRow).join('');
  const skipHtml = skipRows
    ? `<details style="margin-top:28px;border-top:2px solid #e5e7eb;padding-top:16px;"><summary style="font-size:14px;color:#111;cursor:pointer;">The AI skipped ${sections.skip.length} — open in case one is for you</summary>
       <table style="width:100%;border-collapse:collapse;margin-top:6px;">${skipRows}</table></details>`
    : '';

  const seenLine =
    sections.alreadySent > 0
      ? `<p style="font-size:13px;color:#555;margin:20px 0 0;"><strong>${sections.alreadySent}</strong> item${
          sections.alreadySent === 1 ? '' : 's'
        } you already saw in earlier emails ${sections.alreadySent === 1 ? 'is' : 'are'} not repeated here${
          APP_LINK
            ? ` — <a href="${esc(APP_LINK)}" style="color:#6366f1;">they are still in your library</a>`
            : ''
        }.</p>`
      : '';

  const html = emailShell(
    heading,
    intro,
    `${favoritesHtml}${readHtml}${skimHtml}${skipHtml}${seenLine}`
  );

  const textParts: string[] = [`${heading} — ${worthCount} worth reading.`];
  if (sections.favorites.length)
    textParts.push(`\n★ Favorites:\n${sections.favorites.map(textLine).join('\n')}`);
  if (sections.read.length) textParts.push(`\nRead:\n${sections.read.map(textLine).join('\n')}`);
  if (sections.skim.length) textParts.push(`\nSkim:\n${sections.skim.map(textLine).join('\n')}`);
  if (sections.skip.length)
    textParts.push(
      `\nThe AI skipped ${sections.skip.length}:\n${sections.skip.map(textLine).join('\n')}`
    );
  if (sections.alreadySent > 0)
    textParts.push(`\n${sections.alreadySent} item(s) from earlier emails are not repeated.`);
  if (APP_LINK) textParts.push(`\nOpen your library: ${APP_LINK}`);

  await sendEmail(to, subject, html, textParts.join('\n'));
}

/** Monthly: a light review of favorites + strong recommendations. No backlog language. */
async function sendMonthlyEmail(to: string, review: MonthlyReview): Promise<void> {
  const shown = review.items.length;
  const subject = `Still worth your attention — ${review.total} item${review.total === 1 ? '' : 's'}`;
  const heading = 'Your monthly Read Worthy review';
  const intro = `A fresh look at ${review.total} favorite${review.total === 1 ? '' : 's'} and strong recommendation${
    review.total === 1 ? '' : 's'
  }. Here ${shown === 1 ? 'is one' : `are ${shown}`} to revisit — open what still matters, or archive what no longer does.`;

  const html = emailShell(
    heading,
    intro,
    sectionHtml('Worth another look', '', review.items.map(compactRow).join(''))
  );
  const text = [
    `${heading} — ${review.total} item(s).`,
    `\nWorth another look:\n${review.items.map(textLine).join('\n')}`,
    APP_LINK ? `\nOpen your library: ${APP_LINK}` : '',
  ].join('\n');

  await sendEmail(to, subject, html, text);
}
