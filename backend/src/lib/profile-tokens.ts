import { GetParameterCommand, PutParameterCommand, SSMClient } from '@aws-sdk/client-ssm';

/**
 * One SSM SecureString parameter holds EVERY user's private-repo token as a JSON
 * map `{ "<userSub>": "<token>" }`. One parameter (not one-per-user) keeps cost
 * flat at this scale. Tokens are fine-grained, read-only, single-repo PATs.
 *
 * The parameter value is NEVER returned to the client — the profile handler only
 * exposes a `hasToken` boolean, and the worker reads the token server-side to
 * fetch a private profile source.
 */
const ssm = new SSMClient({});
const parameterName = () => process.env.PROFILE_TOKENS_PARAM ?? '';

type TokenMap = Record<string, string>;

async function readMap(): Promise<TokenMap> {
  const name = parameterName();
  if (!name) return {};
  try {
    const r = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
    const raw = r.Parameter?.Value?.trim();
    if (!raw) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      // The parameter exists but its value is not JSON. Treat as empty — the
      // next write replaces it with a proper JSON map.
      return {};
    }
    return parsed && typeof parsed === 'object' ? (parsed as TokenMap) : {};
  } catch (err) {
    if (err instanceof Error && err.name === 'ParameterNotFound') return {};
    throw err;
  }
}

async function writeMap(map: TokenMap): Promise<void> {
  const name = parameterName();
  if (!name) return;
  await ssm.send(
    new PutParameterCommand({
      Name: name,
      Value: JSON.stringify(map),
      Type: 'SecureString',
      Overwrite: true,
    })
  );
}

/** Whether a token is stored for this user (no value exposed). */
export async function hasUserToken(userSub: string): Promise<boolean> {
  const map = await readMap();
  return Boolean(map[userSub]);
}

/** Store (non-empty) or clear (empty/undefined) this user's token. */
export async function setUserToken(userSub: string, token: string | undefined): Promise<void> {
  const map = await readMap();
  const trimmed = (token ?? '').trim();
  if (trimmed) {
    map[userSub] = trimmed;
  } else if (userSub in map) {
    delete map[userSub];
  } else {
    return; // nothing to change
  }
  await writeMap(map);
}

/** Read this user's token for server-side use (worker only). */
export async function getUserToken(userSub: string): Promise<string | undefined> {
  const map = await readMap();
  const t = map[userSub];
  return t && t.trim() ? t.trim() : undefined;
}
