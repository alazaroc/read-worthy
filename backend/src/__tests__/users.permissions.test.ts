import type { APIGatewayProxyEvent } from 'aws-lambda';
import {
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminUpdateUserAttributesCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
} from '@aws-sdk/client-cognito-identity-provider';

// Stub only `verifyToken`; the real `authenticate`, `parseBody` and response
// helpers run. Mocking auth also avoids building the JWT verifier at import.
const verifyToken = jest.fn();
jest.mock('../lib/auth.js', () => ({ verifyToken: (...args: unknown[]) => verifyToken(...args) }));

import { handler } from '../handlers/users.js';

// Only the Cognito network call is replaced.
const cognitoSend = jest.fn();
jest
  .spyOn(CognitoIdentityProviderClient.prototype, 'send')
  .mockImplementation((command: unknown) => cognitoSend(command));

function event(
  method: string,
  opts: { body?: unknown; username?: string; resource?: string } = {}
): APIGatewayProxyEvent {
  return {
    httpMethod: method,
    body: opts.body === undefined ? null : JSON.stringify(opts.body),
    headers: {},
    resource: opts.resource ?? '/users',
    pathParameters: opts.username ? { username: opts.username } : null,
  } as unknown as APIGatewayProxyEvent;
}

const authAs = (role: 'ADMIN' | 'USER') =>
  verifyToken.mockResolvedValue({ sub: 'sub-1', email: 'u@test.dev', role });

const sentCommands = () => cognitoSend.mock.calls.map(([command]) => command);

beforeEach(() => {
  jest.clearAllMocks();
  cognitoSend.mockResolvedValue({});
});

describe('users handler — permissions', () => {
  it('returns 401 and touches nothing when the token is missing', async () => {
    verifyToken.mockResolvedValue(null);

    const res = await handler(event('GET'));

    expect(res.statusCode).toBe(401);
    expect(cognitoSend).not.toHaveBeenCalled();
  });

  it.each([
    ['GET', {}],
    ['POST', { body: { email: 'new@test.dev', password: 'longenough1', role: 'ADMIN' } }],
    ['PUT', { username: 'bob', body: { role: 'ADMIN' } }],
    ['DELETE', { username: 'bob' }],
  ])('returns 403 for a USER calling %s and never reaches Cognito', async (method, opts) => {
    authAs('USER');

    const res = await handler(event(method, opts));

    expect(res.statusCode).toBe(403);
    expect(cognitoSend).not.toHaveBeenCalled();
  });

  it('lets a USER read their own profile via /users/me', async () => {
    authAs('USER');

    const res = await handler(event('GET', { resource: '/users/me' }));

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ sub: 'sub-1', email: 'u@test.dev', role: 'USER' });
    expect(cognitoSend).not.toHaveBeenCalled();
  });

  it('lets an ADMIN list users', async () => {
    authAs('ADMIN');
    cognitoSend.mockResolvedValueOnce({
      Users: [
        {
          Username: 'bob',
          Enabled: true,
          UserStatus: 'CONFIRMED',
          Attributes: [
            { Name: 'email', Value: 'bob@test.dev' },
            { Name: 'custom:role', Value: 'USER' },
          ],
        },
      ],
    });

    const res = await handler(event('GET'));

    expect(res.statusCode).toBe(200);
    const { items } = JSON.parse(res.body);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ username: 'bob', email: 'bob@test.dev', role: 'USER' });
    expect(sentCommands()[0]).toBeInstanceOf(ListUsersCommand);
  });

  it('lets an ADMIN create a user with the requested role', async () => {
    authAs('ADMIN');

    const res = await handler(
      event('POST', { body: { email: 'new@test.dev', password: 'longenough1', role: 'ADMIN' } })
    );

    expect(res.statusCode).toBe(201);
    expect(JSON.parse(res.body)).toEqual({ username: 'new@test.dev', role: 'ADMIN' });
    const [command] = sentCommands();
    expect(command).toBeInstanceOf(AdminCreateUserCommand);
    expect(command.input.Username).toBe('new@test.dev');
    expect(command.input.UserAttributes).toContainEqual({ Name: 'custom:role', Value: 'ADMIN' });
  });

  it('rejects invalid create input with 400 before calling Cognito', async () => {
    authAs('ADMIN');

    const res = await handler(
      event('POST', { body: { email: 'not-an-email', password: 'short' } })
    );

    expect(res.statusCode).toBe(400);
    expect(cognitoSend).not.toHaveBeenCalled();
  });

  it('rejects an unknown role on update with 400 before calling Cognito', async () => {
    authAs('ADMIN');

    const res = await handler(event('PUT', { username: 'bob', body: { role: 'SUPERUSER' } }));

    expect(res.statusCode).toBe(400);
    expect(cognitoSend).not.toHaveBeenCalled();
  });

  it('lets an ADMIN change a role', async () => {
    authAs('ADMIN');

    const res = await handler(event('PUT', { username: 'bob', body: { role: 'ADMIN' } }));

    expect(res.statusCode).toBe(200);
    const [command] = sentCommands();
    expect(command).toBeInstanceOf(AdminUpdateUserAttributesCommand);
    expect(command.input.Username).toBe('bob');
  });

  it('lets an ADMIN delete a user', async () => {
    authAs('ADMIN');

    const res = await handler(event('DELETE', { username: 'bob' }));

    expect(res.statusCode).toBe(204);
    const [command] = sentCommands();
    expect(command).toBeInstanceOf(AdminDeleteUserCommand);
    expect(command.input.Username).toBe('bob');
  });

  describe('Cognito errors', () => {
    const cognitoError = (name: string) => Object.assign(new Error(name), { name });

    it('answers 409 when creating a user whose email already exists', async () => {
      authAs('ADMIN');
      cognitoSend.mockRejectedValueOnce(cognitoError('UsernameExistsException'));

      const res = await handler(
        event('POST', { body: { email: 'dup@test.dev', password: 'longenough1', role: 'USER' } })
      );

      expect(res.statusCode).toBe(409);
    });

    it('answers 404 when deleting or updating a user that does not exist', async () => {
      authAs('ADMIN');
      cognitoSend.mockRejectedValue(cognitoError('UserNotFoundException'));

      const del = await handler(event('DELETE', { username: 'ghost' }));
      const put = await handler(event('PUT', { username: 'ghost', body: { role: 'USER' } }));

      expect(del.statusCode).toBe(404);
      expect(put.statusCode).toBe(404);
    });

    it('still answers 500 for an unexpected Cognito failure', async () => {
      authAs('ADMIN');
      cognitoSend.mockRejectedValueOnce(cognitoError('InternalErrorException'));

      const res = await handler(event('DELETE', { username: 'bob' }));

      expect(res.statusCode).toBe(500);
    });
  });
});
