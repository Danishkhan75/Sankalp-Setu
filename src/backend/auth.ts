import { getAuthenticatedUserByUid, type UserRecord } from '../db/users.ts';
import { getJwtSecret } from '../config/serverEnv.ts';
import {
  type RbacPermission,
  type RbacRole,
  evaluateRbacAccess,
  verifyJwtToken,
} from '../utils/donationLogic.ts';

type AuthMode = 'required' | 'optional';

export class AuthenticationRequiredError extends Error {
  constructor() {
    super('Please sign in to continue.');
    this.name = 'AuthenticationRequiredError';
  }
}

function getCookieToken(cookieHeader: string | null): string | null {
  for (const cookie of (cookieHeader || '').split(';')) {
    const [name, ...valueParts] = cookie.trim().split('=');
    if (name === 'sankalpsetu_jwt' && valueParts.length) {
      try {
        return decodeURIComponent(valueParts.join('='));
      } catch {
        return valueParts.join('=');
      }
    }
  }
  return null;
}

async function resolveTokenUser(token: string): Promise<UserRecord | null> {
  const jwt = verifyJwtToken(token, getJwtSecret());
  if (!jwt.valid || !jwt.payload) return null;
  const user = await getAuthenticatedUserByUid(jwt.payload.sub);
  if (!user || user.email.toLowerCase() !== jwt.payload.email.toLowerCase()) return null;
  return {
    ...user,
    category: user.category || jwt.payload.category,
    provider: jwt.payload.provider || user.provider,
  };
}

export async function getRequestUser(request: Request, mode: AuthMode): Promise<UserRecord | undefined> {
  const authorization = request.headers.get('authorization');
  const token =
    authorization?.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : getCookieToken(request.headers.get('cookie'));

  if (token) {
    const user = await resolveTokenUser(token);
    if (user) return user;
  }

  if (mode === 'required') {
    throw new AuthenticationRequiredError();
  }
  return undefined;
}

export async function authorizeRequest(
  request: Request,
  allowedRoles: RbacRole[],
  requiredPermission?: RbacPermission
) {
  const user = await getRequestUser(request, 'required');
  const requestedRole = user?.role || 'donor';
  const email = user?.email;
  const decision = evaluateRbacAccess({
    role: requestedRole,
    email,
    allowedRoles,
    requiredPermission,
  });

  return { user, decision };
}
