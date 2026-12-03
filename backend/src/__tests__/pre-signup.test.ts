import type { PreSignUpTriggerEvent, Context } from 'aws-lambda';

const send = jest.fn();
jest.mock('@aws-sdk/client-cognito-identity-provider', () => {
  const actual = jest.requireActual('@aws-sdk/client-cognito-identity-provider');
  return {
    ...actual,
    CognitoIdentityProviderClient: jest.fn(() => ({ send: (...a: unknown[]) => send(...a) })),
  };
});

import { handler } from '../handlers/pre-signup.js';

const NATIVE_USERNAME = '0d006724-e011-70e5-0580-79f3c41ac2a6';
const PICTURE = 'https://lh3.googleusercontent.com/a/photo';

function googleEvent(userAttributes: Record<string, string>): PreSignUpTriggerEvent {
  return {
    triggerSource: 'PreSignUp_ExternalProvider',
    userName: 'Google_114265682866954774095',
    userPoolId: 'pool-1',
    request: { userAttributes },
    response: {},
  } as unknown as PreSignUpTriggerEvent;
}

const run = (event: PreSignUpTriggerEvent) =>
  handler(event, {} as Context, () => undefined) as Promise<PreSignUpTriggerEvent>;

const commandNames = () => send.mock.calls.map(([cmd]) => cmd.constructor.name);

beforeEach(() => send.mockReset());

describe('pre-signup Google linking', () => {
  it('links the Google identity to the existing native user of the same email', async () => {
    send.mockImplementation(async (cmd) =>
      cmd.constructor.name === 'ListUsersCommand' ? { Users: [{ Username: NATIVE_USERNAME }] } : {}
    );

    const result = await run(googleEvent({ email: 'a@b.com', picture: PICTURE }));

    expect(commandNames()).toEqual(['ListUsersCommand', 'AdminLinkProviderForUserCommand']);
    const link = send.mock.calls[1][0].input;
    expect(link.DestinationUser).toEqual({
      ProviderName: 'Cognito',
      ProviderAttributeValue: NATIVE_USERNAME,
    });
    expect(link.SourceUser.ProviderAttributeValue).toBe('114265682866954774095');
    expect(result.response.autoConfirmUser).toBe(true);
  });

  it('does not link anything for a brand-new Google user', async () => {
    send.mockResolvedValue({ Users: [] });

    const result = await run(googleEvent({ email: 'new@b.com', picture: PICTURE }));

    expect(commandNames()).toEqual(['ListUsersCommand']);
    expect(result.response.autoConfirmUser).toBe(true);
  });
});
