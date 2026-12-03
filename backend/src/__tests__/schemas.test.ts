import { adminCreateUserSchema, documentPatchSchema } from '@app/shared';
import { formatZodErrors } from '../lib/zod-errors.js';

describe('adminCreateUserSchema', () => {
  it('defaults role to USER', () => {
    const parsed = adminCreateUserSchema.parse({
      email: 'user@test.dev',
      password: 'Secret123',
    });
    expect(parsed.role).toBe('USER');
  });

  it('rejects an invalid email', () => {
    const result = adminCreateUserSchema.safeParse({ email: 'nope', password: 'Secret123' });
    expect(result.success).toBe(false);
  });
});

describe('formatZodErrors', () => {
  it('returns a readable message including the field path', () => {
    const result = adminCreateUserSchema.safeParse({ email: 'nope', password: 'short' });
    if (result.success) throw new Error('expected validation to fail');
    const msg = formatZodErrors(result.error.issues);
    expect(msg).toContain('email');
  });
});

describe('documentPatchSchema personal signals', () => {
  it('accepts independent favorite, preference and knowledge fields', () => {
    const result = documentPatchSchema.safeParse({
      starred: true,
      contentPreference: 'less',
      knowledgeSignal: 'known',
      userFeedback: 'down',
    });
    expect(result.success).toBe(true);
  });

  it('accepts null to clear preference and knowledge signals', () => {
    const result = documentPatchSchema.safeParse({
      contentPreference: null,
      knowledgeSignal: null,
    });
    expect(result.success).toBe(true);
  });

  it('rejects an unknown knowledge signal', () => {
    const result = documentPatchSchema.safeParse({ knowledgeSignal: 'imported' });
    expect(result.success).toBe(false);
  });
});
