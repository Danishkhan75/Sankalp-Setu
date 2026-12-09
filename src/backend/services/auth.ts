import {
  authenticateFirebase as authenticateVerifiedFirebase,
  loginWithPassword,
  requestPasswordReset,
  resendRegistrationOtp,
  resetPassword,
  startRegistration,
  verifyRegistration,
  type AuthServiceResult,
} from '../authAccounts.ts';

const DEFAULT_APP_URL =
  'https://ais-dev-czjeul4wtggzbwcfeblieo-863474810067.asia-southeast1.run.app';

function asRouteResult(result: AuthServiceResult) {
  const error = result.body.error;
  return {
    status: result.status,
    token: result.token,
    response: result.body,
    error: typeof error === 'string' ? error : undefined,
  };
}

export async function authenticate(
  body: Record<string, unknown>,
  routeMode: 'login' | 'signup',
  remoteAddress = 'unknown'
) {
  return asRouteResult(
    routeMode === 'signup'
      ? await startRegistration(body, remoteAddress)
      : await loginWithPassword(body, remoteAddress)
  );
}

export async function verifyEmail(body: Record<string, unknown>, remoteAddress = 'unknown') {
  return asRouteResult(await verifyRegistration(body, remoteAddress));
}

export async function resendVerification(body: Record<string, unknown>, remoteAddress = 'unknown') {
  return asRouteResult(await resendRegistrationOtp(body, remoteAddress));
}

export async function forgotPassword(body: Record<string, unknown>, remoteAddress = 'unknown') {
  return asRouteResult(await requestPasswordReset(body, remoteAddress));
}

export async function updatePassword(body: Record<string, unknown>, remoteAddress = 'unknown') {
  return asRouteResult(await resetPassword(body, remoteAddress));
}

export async function authenticateSocial(body: Record<string, unknown>) {
  const result = await authenticateVerifiedFirebase(body);
  return {
    status: result.status,
    token: result.token,
    response: result.body,
    error: typeof result.body.error === 'string' ? result.body.error : undefined,
  };
}

export async function authenticateFirebase(body: Record<string, unknown>) {
  return authenticateSocial(body);
}

export function getOAuthAuthorizationUrl(input: {
  provider: string;
  role: string;
  category: string;
}) {
  const provider = input.provider.toLowerCase();
  const baseUrl = process.env.APP_URL || DEFAULT_APP_URL;
  const redirectUri = `${baseUrl.replace(/\/$/, '')}/auth/callback`;
  const state = Buffer.from(
    JSON.stringify({
      provider,
      role: input.role,
      category: input.category,
    })
  ).toString('base64url');

  if (provider === 'facebook' || provider === 'instagram') {
    const clientId =
      provider === 'facebook'
        ? process.env.FACEBOOK_CLIENT_ID || process.env.CLIENT_ID || ''
        : process.env.INSTAGRAM_CLIENT_ID || process.env.CLIENT_ID || '';
    const params = new URLSearchParams({
      client_id:
        clientId ||
        (provider === 'facebook' ? 'sankalpsetu_fb_client_id' : 'sankalpsetu_ig_client_id'),
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: provider === 'facebook' ? 'email,public_profile' : 'user_profile,user_media',
      state,
    });
    const authorizeUrl =
      provider === 'facebook'
        ? `https://www.facebook.com/v19.0/dialog/oauth?${params.toString()}`
        : `https://api.instagram.com/oauth/authorize?${params.toString()}`;
    return { url: authorizeUrl, configured: Boolean(clientId), redirectUri };
  }

  const clientId = process.env.GOOGLE_CLIENT_ID || process.env.CLIENT_ID || '';
  const params = new URLSearchParams({
    client_id: clientId || 'sankalpsetu_google_client_id',
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
  });
  return {
    url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
    configured: Boolean(clientId),
    redirectUri,
  };
}
