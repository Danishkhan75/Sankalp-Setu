import { Request, Response, NextFunction } from 'express';
import { getAuthenticatedUserByUid } from '../db/users.ts';
import {
  verifyJwtToken,
  evaluateRbacAccess,
  RbacRole,
  RbacPermission,
} from '../utils/donationLogic.ts';
import { getJwtSecret } from '../config/serverEnv.ts';

export interface AuthenticatedUser {
  id: number;
  uid: string;
  email: string;
  name: string;
  role: string;
  category?: string;
  provider?: 'email_jwt' | 'google' | 'facebook' | 'instagram' | string;
}

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
  rbac?: {
    effectiveRole: RbacRole;
    grantedPermissions: RbacPermission[];
  };
}

function extractCookieToken(cookieHeader?: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const [k, v] = part.trim().split('=');
    if (k === 'sankalpsetu_jwt' && v) {
      return decodeURIComponent(v);
    }
  }
  return null;
}

async function resolveUserFromToken(token: string): Promise<AuthenticatedUser | null> {
  const jwtCheck = verifyJwtToken(token, getJwtSecret());
  if (!jwtCheck.valid || !jwtCheck.payload) return null;
  const user = await getAuthenticatedUserByUid(jwtCheck.payload.sub);
  if (!user || user.email.toLowerCase() !== jwtCheck.payload.email.toLowerCase()) return null;
  return {
    ...user,
    category: user.category || jwtCheck.payload.category,
    provider: jwtCheck.payload.provider || user.provider,
  };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.split('Bearer ')[1]
        : extractCookieToken(req.headers.cookie);

    if (bearerToken) {
      const resolved = await resolveUserFromToken(bearerToken);
      if (resolved) {
        req.user = resolved;
        return next();
      }
    }
    return res.status(401).json({ error: 'Please sign in to continue.' });
  } catch (error) {
    console.error('Authentication middleware failed:', error);
    return res.status(503).json({ error: 'Authentication is temporarily unavailable.' });
  }
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction
) => {
  try {
    const authHeader = req.headers.authorization;
    const bearerToken =
      authHeader && authHeader.startsWith('Bearer ')
        ? authHeader.split('Bearer ')[1]
        : extractCookieToken(req.headers.cookie);

    if (bearerToken) {
      const resolved = await resolveUserFromToken(bearerToken);
      if (resolved) {
        req.user = resolved;
      }
    }
  } catch (error) {
    console.error('Optional authentication could not be resolved:', error);
    req.user = undefined;
  }
  return next();
};

/**
 * RBAC (Role-Based Access Control) Middleware:
 * Enforces allowed roles and granular permission checks on API endpoints.
 */
export const requireRole = (
  allowedRoles: RbacRole[],
  requiredPermission?: RbacPermission
) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    await requireAuth(req, res, () => {});
    if (res.headersSent || !req.user) return;
    const roleToEvaluate = req.user.role;
    const emailToEvaluate = req.user.email;

    const decision = evaluateRbacAccess({
      role: roleToEvaluate,
      email: emailToEvaluate,
      allowedRoles,
      requiredPermission,
    });

    if (!decision.allowed) {
      return res.status(403).json({
        error: decision.reason || 'Forbidden: Insufficient RBAC role or permission.',
        code: 'RBAC_ACCESS_DENIED',
        currentRole: decision.effectiveRole,
        allowedRoles,
        requiredPermission,
      });
    }

    req.rbac = {
      effectiveRole: decision.effectiveRole,
      grantedPermissions: decision.grantedPermissions,
    };
    return next();
  };
};


