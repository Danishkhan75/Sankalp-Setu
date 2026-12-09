import {
  errorMessage,
  jsonResponse,
  readJsonBody,
  RequestBodyTooLargeError,
} from '../../../../backend/http.ts';
import {
  authenticate,
  authenticateFirebase,
  authenticateSocial,
  forgotPassword,
  resendVerification,
  updatePassword,
  verifyEmail,
} from '../../../../backend/services/auth.ts';
import { forwardToLegacy } from '../../../../backend/legacyProxy.ts';
import { AuthServiceError } from '../../../../backend/authAccounts.ts';

export async function POST(request: Request, context: { params: Promise<{ mode: string }> }) {
  const { mode: routeMode } = await context.params;
  if (
    routeMode !== 'login' &&
    routeMode !== 'signup' &&
    routeMode !== 'social' &&
    routeMode !== 'firebase' &&
    routeMode !== 'verify-email' &&
    routeMode !== 'resend-verification' &&
    routeMode !== 'forgot-password' &&
    routeMode !== 'reset-password'
  ) {
    return forwardToLegacy(request);
  }

  try {
    const body = await readJsonBody(request);
    const remoteAddress =
      request.headers.get('x-real-ip') ||
      request.headers.get('cf-connecting-ip') ||
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      'unknown';
    const result =
      routeMode === 'login' || routeMode === 'signup'
        ? await authenticate(body, routeMode, remoteAddress)
        : routeMode === 'social'
          ? await authenticateSocial(body)
          : routeMode === 'firebase'
            ? await authenticateFirebase(body)
            : routeMode === 'verify-email'
              ? await verifyEmail(body, remoteAddress)
              : routeMode === 'resend-verification'
                ? await resendVerification(body, remoteAddress)
                : routeMode === 'forgot-password'
                  ? await forgotPassword(body, remoteAddress)
                  : await updatePassword(body, remoteAddress);
    if (result.status !== 200 && result.status !== 202) {
      return jsonResponse({ error: result.error || 'Authentication failed.' }, result.status);
    }
    const response = jsonResponse(result.response || {}, result.status);
    if (result.token) {
      const secure = new URL(request.url).protocol === 'https:';
      response.headers.append(
        'Set-Cookie',
        `sankalpsetu_jwt=${encodeURIComponent(result.token)}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}; Max-Age=604800`
      );
    }
    return response;
  } catch (error) {
    const status =
      error instanceof AuthServiceError
        ? error.status
        : error instanceof RequestBodyTooLargeError
          ? 413
          : error instanceof SyntaxError
            ? 400
            : 500;
    if (status === 500) console.error('Authentication request failed:', error);
    return jsonResponse(
      { error: error instanceof AuthServiceError ? error.message : errorMessage(error, 'Authentication failed') },
      status
    );
  }
}

export const GET = forwardToLegacy;
export const HEAD = forwardToLegacy;
export const PUT = forwardToLegacy;
export const PATCH = forwardToLegacy;
export const DELETE = forwardToLegacy;
export const OPTIONS = forwardToLegacy;

