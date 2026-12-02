const send = jest.fn();
jest.mock('@aws-sdk/client-ssm', () => ({
  SSMClient: jest.fn(() => ({ send: (...a: unknown[]) => send(...a) })),
  GetParameterCommand: jest.fn((input: unknown) => ({ kind: 'get', input })),
  PutParameterCommand: jest.fn((input: unknown) => ({ kind: 'put', input })),
}));

import { getUserToken, hasUserToken, setUserToken } from '../lib/profile-tokens.js';

const PARAM = '/read-worthy/prod/profile-tokens';
const stored = (map: unknown) =>
  send.mockResolvedValueOnce({ Parameter: { Value: JSON.stringify(map) } });

beforeEach(() => {
  send.mockReset();
  process.env.PROFILE_TOKENS_PARAM = PARAM;
});

describe('profile-tokens (SSM SecureString)', () => {
  it('reads with decryption and returns the trimmed user token', async () => {
    stored({ u1: '  tok  ' });
    expect(await getUserToken('u1')).toBe('tok');
    expect(send.mock.calls[0][0]).toEqual({
      kind: 'get',
      input: { Name: PARAM, WithDecryption: true },
    });
  });

  it('treats a missing parameter as empty', async () => {
    send.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'ParameterNotFound' }));
    expect(await hasUserToken('u1')).toBe(false);
  });

  it('treats non-JSON values as empty and rethrows other errors', async () => {
    send.mockResolvedValueOnce({ Parameter: { Value: 'not json' } });
    expect(await getUserToken('u1')).toBeUndefined();
    send.mockRejectedValueOnce(
      Object.assign(new Error('denied'), { name: 'AccessDeniedException' })
    );
    await expect(getUserToken('u1')).rejects.toThrow('denied');
  });

  it('writes the merged map as an overwriting SecureString', async () => {
    stored({ u1: 'a' });
    send.mockResolvedValueOnce({});
    await setUserToken('u2', ' b ');
    expect(send.mock.calls[1][0]).toEqual({
      kind: 'put',
      input: {
        Name: PARAM,
        Value: JSON.stringify({ u1: 'a', u2: 'b' }),
        Type: 'SecureString',
        Overwrite: true,
      },
    });
  });

  it('clears a token, and skips the write when nothing changes', async () => {
    stored({ u1: 'a' });
    send.mockResolvedValueOnce({});
    await setUserToken('u1', '');
    expect(JSON.parse(send.mock.calls[1][0].input.Value)).toEqual({});
    send.mockClear();
    stored({});
    await setUserToken('ghost', undefined);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('is a no-op without the env var', async () => {
    delete process.env.PROFILE_TOKENS_PARAM;
    expect(await getUserToken('u1')).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
  });
});
