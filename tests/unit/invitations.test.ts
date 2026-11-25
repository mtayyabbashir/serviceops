import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { safeNextPath } from '@/lib/http/safe-redirect';
import { ACCEPT_MESSAGES, decideAcceptance } from '@/modules/invitations/acceptance';
import { INVITATION_DENIALS, invitationErrorMessage } from '@/modules/invitations/errors';
import { inviteSchema, onboardingSchema } from '@/modules/invitations/schema';
import { hashInvitationToken, isTokenShape, maskEmail, sameEmail } from '@/modules/invitations/token';

const TOKEN = 'M11ZMxwXrMdsgaPYfcZTOnxf38o0QgOqkM6D4GG0NTw';

describe('invitation token (D6-3)', () => {
  it('accepts only the 43-character base64url shape', () => {
    expect(isTokenShape(TOKEN)).toBe(true);
    expect(isTokenShape(TOKEN.slice(1))).toBe(false);
    expect(isTokenShape(`${TOKEN.slice(1)}=`)).toBe(false);
    expect(isTokenShape(`${TOKEN.slice(1)}/`)).toBe(false);
    expect(isTokenShape(undefined)).toBe(false);
  });

  it('hashes like the database: hex SHA-256 of the UTF-8 token', () => {
    const hash = hashInvitationToken(TOKEN);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(createHash('sha256').update(Buffer.from(TOKEN, 'utf8')).digest('hex'));
    // Known vector: sha256("abc").
    expect(hashInvitationToken('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('masks an email address and compares case-insensitively', () => {
    expect(maskEmail('nadia.hussain@elmwood.test')).toBe('n•••@elmwood.test');
    expect(maskEmail('broken')).toBe('•••');
    expect(sameEmail(' Nadia@Elmwood.TEST', 'nadia@elmwood.test')).toBe(true);
    expect(sameEmail('a@x.test', 'b@x.test')).toBe(false);
    expect(sameEmail(null, 'b@x.test')).toBe(false);
  });
});

describe('decideAcceptance (USER_ONBOARDING §3)', () => {
  const base = { invitedEmail: 'new@elmwood.test', sessionEmail: null, accountState: 'none' as const };

  it.each(['expired', 'revoked', 'accepted', 'invalid'] as const)('shows the %s state', (state) => {
    expect(decideAcceptance({ ...base, state, sessionEmail: 'new@elmwood.test' })).toEqual({
      kind: 'state',
      state,
    });
  });

  it('creates an account when the address has none', () => {
    expect(decideAcceptance({ ...base, state: 'pending' })).toEqual({ kind: 'create_account', create: true });
  });

  it('reuses an account without password or authenticator (earlier attempt)', () => {
    expect(decideAcceptance({ ...base, state: 'pending', accountState: 'needs_setup' })).toEqual({
      kind: 'create_account',
      create: false,
    });
  });

  it('asks an existing account to sign in first', () => {
    expect(decideAcceptance({ ...base, state: 'pending', accountState: 'existing' })).toEqual({
      kind: 'sign_in',
    });
  });

  it('accepts with the session of the invited address', () => {
    expect(
      decideAcceptance({
        ...base,
        state: 'pending',
        accountState: 'existing',
        sessionEmail: 'NEW@elmwood.test',
      }),
    ).toEqual({ kind: 'accept_with_session' });
  });

  it('refuses a session for a different address, whatever the account state', () => {
    for (const accountState of ['none', 'needs_setup', 'existing'] as const)
      expect(
        decideAcceptance({ ...base, state: 'pending', accountState, sessionEmail: 'other@elmwood.test' }),
      ).toEqual({ kind: 'mismatch' });
  });

  it('has a message for every refusal result', () => {
    for (const key of Object.keys(ACCEPT_MESSAGES)) expect(ACCEPT_MESSAGES[key as 'invalid']).toBeTruthy();
  });
});

describe('inviteSchema', () => {
  const valid = {
    tenant: 'elmwood-dental',
    email: '  Nadia.Hussain@Elmwood.TEST ',
    firstName: '  Nadia ',
    lastName: 'Hussain',
    roleId: '6f1d3c3a-6b1e-4c1a-9e1a-0a5f3b2c1d00',
    branchId: null,
    message: 'Welcome\r\nto the team ',
  };

  it('normalises email, names and line breaks', () => {
    const parsed = inviteSchema.parse(valid);
    expect(parsed.email).toBe('nadia.hussain@elmwood.test');
    expect(parsed.firstName).toBe('Nadia');
    expect(parsed.message).toBe('Welcome\nto the team');
  });

  it.each([
    ['email', 'not-an-email'],
    ['firstName', '   '],
    ['firstName', 'x'.repeat(81)],
    ['lastName', 'Zero\u200bWidth'],
    ['message', 'x'.repeat(501)],
    ['message', 'bell\u0007'],
    ['roleId', 'admin'],
  ])('rejects an invalid %s', (field, value) => {
    expect(inviteSchema.safeParse({ ...valid, [field]: value }).success).toBe(false);
  });
});

describe('onboardingSchema', () => {
  it('requires matching passwords and names', () => {
    const base = {
      firstName: 'Nadia',
      lastName: 'Hussain',
      password: 'a long password',
      confirm: 'a long password',
    };
    expect(onboardingSchema.safeParse(base).success).toBe(true);
    expect(onboardingSchema.safeParse({ ...base, confirm: 'different' }).success).toBe(false);
    expect(onboardingSchema.safeParse({ ...base, firstName: '' }).success).toBe(false);
  });
});

describe('invitation error keys', () => {
  it.each([
    'forbidden',
    'rate_limited',
    'role_not_delegable',
    'branch_not_covered',
    'already_member',
    'member_inactive',
    'invitation_pending',
    'resend_limit',
    'resend_too_soon',
  ])('maps %s to its own text', (key) => {
    expect(invitationErrorMessage(key)).not.toBe(invitationErrorMessage('something_else'));
  });

  it('audits escalation refusals as access denials', () => {
    expect(INVITATION_DENIALS.has('role_not_delegable')).toBe(true);
    expect(INVITATION_DENIALS.has('invitation_pending')).toBe(false);
  });
});

describe('safeNextPath for invitation links', () => {
  it('allows the invitation and onboarding pages', () => {
    expect(safeNextPath(`/invite/${TOKEN}`)).toBe(`/invite/${TOKEN}`);
    expect(safeNextPath('/onboarding/password')).toBe('/onboarding/password');
  });

  it.each([`/invite/${TOKEN}x`, '/invite/short', `/invite/${TOKEN}/../../login`, '/invite/'])(
    'rejects %s',
    (path) => {
      expect(safeNextPath(path)).toBe('/app');
    },
  );
});
