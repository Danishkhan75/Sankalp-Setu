import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AuthServiceError,
  ensureDoctorAccountApproved,
  resolveFirebaseRoleForVerifiedIdentity,
} from './authAccounts.ts';
import { getOAuthAuthorizationUrl } from './services/auth.ts';
import { forwardToLegacy, shouldForwardToLegacy } from './legacyProxy.ts';
import { ADMIN_OFFICIAL_EMAIL } from '../utils/donationLogic.ts';

async function withEnvironment<T>(
  key: string,
  value: string | undefined,
  run: () => T | Promise<T>
): Promise<T> {
  const previous = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
}

test('verified Google sign-in grants admin only to the allowlisted primary admin email', () => {
  assert.equal(
    resolveFirebaseRoleForVerifiedIdentity(
      ADMIN_OFFICIAL_EMAIL,
      'donor',
      'google.com'
    ),
    'admin'
  );
  assert.equal(
    resolveFirebaseRoleForVerifiedIdentity(
      'donor@example.test',
      'fundraiser',
      'google.com'
    ),
    'fundraiser'
  );
  assert.equal(
    resolveFirebaseRoleForVerifiedIdentity(
      'doctor@example.test',
      'doctor',
      'google.com'
    ),
    'doctor'
  );
  assert.throws(
    () =>
      resolveFirebaseRoleForVerifiedIdentity(
        'donor@example.test',
        'admin',
        'google.com'
      ),
    (error) => error instanceof AuthServiceError && error.status === 403
  );
  assert.throws(
    () =>
      resolveFirebaseRoleForVerifiedIdentity(
        ADMIN_OFFICIAL_EMAIL,
        'admin',
        'github.com'
      ),
    (error) => error instanceof AuthServiceError && error.status === 403
  );
});

test('doctor accounts cannot sign in until an administrator approves them', () => {
  assert.throws(
    () => ensureDoctorAccountApproved('doctor', 'pending'),
    (error) =>
      error instanceof AuthServiceError &&
      error.status === 403 &&
      error.message.includes('administrator approval')
  );
  assert.throws(
    () => ensureDoctorAccountApproved('doctor'),
    (error) => error instanceof AuthServiceError && error.status === 403
  );
  assert.doesNotThrow(() => ensureDoctorAccountApproved('doctor', 'approved'));
  assert.doesNotThrow(() => ensureDoctorAccountApproved('donor', 'pending'));
});

test('OAuth authorization URL preserves provider configuration and callback state', async () => {
  await withEnvironment('APP_URL', 'https://app.example.test/', () =>
    withEnvironment('FACEBOOK_CLIENT_ID', 'facebook-client', () => {
      const result = getOAuthAuthorizationUrl({
        provider: 'facebook',
        role: 'donor',
        category: 'Village & Rural',
      });
      const url = new URL(result.url);
      const state = JSON.parse(
        Buffer.from(url.searchParams.get('state') || '', 'base64url').toString('utf8')
      );

      assert.equal(result.configured, true);
      assert.equal(result.redirectUri, 'https://app.example.test/auth/callback');
      assert.equal(url.searchParams.get('client_id'), 'facebook-client');
      assert.equal(url.searchParams.get('scope'), 'email,public_profile');
      assert.deepEqual(state, {
        provider: 'facebook',
        role: 'donor',
        category: 'Village & Rural',
      });
      const googleUrl = new URL(
        getOAuthAuthorizationUrl({
          provider: 'google',
          role: 'donor',
          category: 'All Categories',
        }).url
      );
      assert.equal(googleUrl.searchParams.get('scope'), 'openid email profile');
    })
  );
});

test('legacy forwarding is explicit and unavailable routes fail with 501 without a target', async () => {
  await withEnvironment('LEGACY_API_URL', undefined, async () => {
    assert.equal(shouldForwardToLegacy(), false);
    const response = await forwardToLegacy(new Request('https://api.example.test/api/unknown'));
    assert.equal(response.status, 501);
    assert.equal((await response.json()).code, 'LEGACY_BACKEND_UNAVAILABLE');
  });
});
