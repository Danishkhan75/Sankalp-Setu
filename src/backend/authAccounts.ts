import {
  createHmac,
  randomBytes,
  randomInt,
  randomUUID,
  scrypt as scryptCallback,
  timingSafeEqual,
} from 'node:crypto';
import type { PoolClient } from 'pg';
import nodemailer, { type Transporter } from 'nodemailer';
import { getRequiredServerEnv } from '../config/serverEnv.ts';
import { ADMIN_OFFICIAL_EMAIL, signJwtToken, type AuthProviderType } from '../utils/donationLogic.ts';
import { pool, postgresConfigured } from '../db/index.ts';
import { adminAuth } from '../lib/firebase-admin.ts';

const OTP_LIFETIME_MS = 10 * 60 * 1000;
const OTP_RESEND_DELAY_MS = 60 * 1000;
const RESET_TOKEN_LIFETIME_MS = 30 * 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;
const MAX_PASSWORD_LENGTH = 128;
const AUTH_CATEGORIES = new Set([
  'Freelancer & Startup',
  'Personal & Family',
  'Medical & Emergency',
  'City Welfare',
  'Village & Rural',
  'Education & Relief',
  'All Categories',
]);

export class AuthServiceError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'AuthServiceError';
  }
}

export interface AuthServiceResult {
  status: number;
  body: Record<string, unknown>;
  token?: string;
}

type RegisteredRole = 'admin' | 'donor' | 'fundraiser' | 'user' | 'doctor';
type Mailer = { transporter: Transporter; from: string };
type UserRow = {
  id: number;
  uid: string;
  email: string;
  name: string;
  role: RegisteredRole;
  approval_status?: string;
  category: string;
  created_at: Date;
};

function assertDatabaseConfigured(): void {
  if (!postgresConfigured) {
    throw new AuthServiceError('Authentication database is not configured.', 503);
  }
}

function validateEmail(value: unknown): string {
  const email = String(value || '').trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AuthServiceError('Enter a valid email address.', 400);
  }
  return email;
}

function validatePassword(value: unknown): string {
  const password = typeof value === 'string' ? value : '';
  if (password.length < 12 || password.length > MAX_PASSWORD_LENGTH) {
    throw new AuthServiceError('Password must be 12–128 characters long.', 400);
  }
  if (Buffer.byteLength(password, 'utf8') > 512) {
    throw new AuthServiceError('Password is too long.', 400);
  }
  return password;
}

function getAuthPepper(): string {
  return getRequiredAuthEnv('AUTH_TOKEN_PEPPER');
}

function getRequiredAuthEnv(name: string): string {
  try {
    return getRequiredServerEnv(name);
  } catch {
    throw new AuthServiceError('Authentication service is not configured.', 503);
  }
}

function digest(value: string, purpose: string): string {
  return createHmac('sha256', getAuthPepper()).update(`${purpose}:${value}`).digest('hex');
}

function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return new Promise((resolve, reject) => {
    scryptCallback(
      password,
      salt,
      64,
      { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, derivedKey) => {
        if (error) return reject(error);
        resolve(`scrypt$16384$8$1$${salt.toString('base64url')}$${Buffer.from(derivedKey).toString('base64url')}`);
      }
    );
  });
}

function verifyPassword(password: string, encoded: string): Promise<boolean> {
  const [algorithm, n, r, p, saltValue, expectedValue] = encoded.split('$');
  if (
    algorithm !== 'scrypt' ||
    n !== '16384' ||
    r !== '8' ||
    p !== '1' ||
    !saltValue ||
    !expectedValue
  ) {
    return Promise.resolve(false);
  }
  const salt = Buffer.from(saltValue, 'base64url');
  const expected = Buffer.from(expectedValue, 'base64url');
  if (salt.length !== 16 || expected.length !== 64) return Promise.resolve(false);
  return new Promise((resolve, reject) => {
    scryptCallback(
      password,
      salt,
      expected.length,
      { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (error, derivedKey) => {
        if (error) return reject(error);
        resolve(timingSafeEqual(Buffer.from(derivedKey), expected));
      }
    );
  });
}

async function transaction<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
  assertDatabaseConfigured();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await callback(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function enforceRateLimit(
  client: PoolClient,
  action: string,
  identity: string,
  limit: number,
  windowMs: number
): Promise<void> {
  const bucketHash = digest(`${action}:${identity}`, 'rate-limit');
  const result = await client.query<{ attempts: number }>(
    `INSERT INTO auth_rate_limits (bucket_hash, attempts, window_started_at)
     VALUES ($1, 1, now())
     ON CONFLICT (bucket_hash) DO UPDATE SET
       attempts = CASE
         WHEN auth_rate_limits.window_started_at <= now() - ($2::double precision * interval '1 millisecond')
         THEN 1 ELSE auth_rate_limits.attempts + 1
       END,
       window_started_at = CASE
         WHEN auth_rate_limits.window_started_at <= now() - ($2::double precision * interval '1 millisecond')
         THEN now() ELSE auth_rate_limits.window_started_at
       END
     RETURNING attempts`,
    [bucketHash, windowMs]
  );
  if (Number(result.rows[0]?.attempts) > limit) {
    throw new AuthServiceError('Too many requests. Please try again later.', 429);
  }
}

async function enforceEmailAndIpLimit(
  client: PoolClient,
  action: string,
  email: string,
  ipAddress: string,
  limit: number,
  windowMs: number,
  ipLimit: number
): Promise<void> {
  await enforceRateLimit(client, `${action}:email`, email, limit, windowMs);
  await enforceRateLimit(client, `${action}:ip`, ipAddress || 'unknown', ipLimit, windowMs);
}

function getMailer(): Mailer {
  const host = getRequiredAuthEnv('SMTP_HOST');
  const port = Number(getRequiredAuthEnv('SMTP_PORT'));
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new AuthServiceError('Email delivery is not configured correctly.', 503);
  }
  const secure = port === 465;
  return {
    transporter: nodemailer.createTransport({
      host,
      port,
      secure,
      requireTLS: !secure,
      auth: {
        user: getRequiredAuthEnv('SMTP_USER'),
        pass: getRequiredAuthEnv('SMTP_PASSWORD'),
      },
    }),
    from: getRequiredAuthEnv('SMTP_FROM'),
  };
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character];
  });
}

async function sendMail(message: {
  to: string;
  subject: string;
  text: string;
  html: string;
}): Promise<void> {
  const mailer = getMailer();
  try {
    await mailer.transporter.sendMail({ from: mailer.from, ...message });
  } catch (error) {
    console.error(
      'Authentication email delivery failed:',
      error instanceof Error ? error.message : 'Unknown SMTP error'
    );
    throw new AuthServiceError('Unable to deliver email right now. Please try again later.', 503);
  }
}

function getResetUrl(token: string): string {
  const configuredUrl = getRequiredAuthEnv('APP_URL');
  const url = new URL('/', configuredUrl);
  const isLocalhost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(isLocalhost && url.protocol === 'http:')) {
    throw new AuthServiceError('Password reset URL must use HTTPS.', 503);
  }
  url.searchParams.set('resetToken', token);
  return url.toString();
}

function mapRole(role: unknown): RegisteredRole {
  return role === 'admin' || role === 'fundraiser' || role === 'user' || role === 'doctor'
    ? role
    : 'donor';
}

export function ensureDoctorAccountApproved(role: string, approvalStatus?: string): void {
  if (role === 'doctor' && approvalStatus !== 'approved') {
    throw new AuthServiceError(
      'Your doctor account is awaiting administrator approval.',
      403
    );
  }
}

export function resolveFirebaseRoleForVerifiedIdentity(
  email: string,
  requestedRole: unknown,
  signInProvider: string
): RegisteredRole {
  if (email === ADMIN_OFFICIAL_EMAIL) {
    if (signInProvider !== 'google.com') {
      throw new AuthServiceError(
        'The primary admin account must use its verified Google identity or authorized password.',
        403
      );
    }
    return 'admin';
  }
  if (requestedRole === 'admin') {
    throw new AuthServiceError(
      'Admin access is restricted to the primary platform account.',
      403
    );
  }
  return requestedRole === 'fundraiser' || requestedRole === 'user' || requestedRole === 'doctor'
    ? requestedRole
    : 'donor';
}

function toSession(user: UserRow, provider: AuthProviderType): AuthServiceResult {
  const role = mapRole(user.role);
  const publicUser = {
    id: Number(user.id),
    uid: user.uid,
    email: user.email,
    name: user.name,
    role,
    category: user.category || 'All Categories',
    provider,
  };
  const token = signJwtToken(
    {
      sub: user.uid,
      email: user.email,
      name: user.name,
      role,
      category: publicUser.category,
      provider,
    },
    getRequiredAuthEnv('JWT_SECRET')
  );
  return {
    status: 200,
    token,
    body: {
      user: publicUser,
      message: `Signed in as ${user.name}.`,
    },
  };
}

function getRemoteAddress(value: string): string {
  return value.slice(0, 128) || 'unknown';
}

export async function startRegistration(
  body: Record<string, unknown>,
  remoteAddress: string
): Promise<AuthServiceResult> {
  assertDatabaseConfigured();
  const email = validateEmail(body.email);
  if (email === ADMIN_OFFICIAL_EMAIL) {
    throw new AuthServiceError('Admin accounts cannot be created through public registration.', 403);
  }
  const name = String(body.name || '').trim();
  if (name.length < 2 || name.length > 80) {
    throw new AuthServiceError('Enter your name (2–80 characters).', 400);
  }
  const password = validatePassword(body.password);
  const role: RegisteredRole =
    body.role === 'fundraiser' || body.role === 'user' || body.role === 'doctor'
      ? body.role
      : 'donor';
  if (body.role === 'admin') {
    throw new AuthServiceError('Admin accounts cannot be created through public registration.', 403);
  }
  const category = String(body.category || 'All Categories').trim();
  if (!AUTH_CATEGORIES.has(category)) {
    throw new AuthServiceError('Select a valid account category.', 400);
  }
  const passwordHash = await hashPassword(password);
  const otp = randomInt(0, 1000000).toString().padStart(6, '0');
  const otpHash = digest(otp, 'email-otp');
  const ip = getRemoteAddress(remoteAddress);

  await transaction(async (client) => {
    await enforceEmailAndIpLimit(client, 'signup', email, ip, 5, 60 * 60 * 1000, 20);
    const existing = await client.query(
      'SELECT 1 FROM users WHERE lower(email) = $1 LIMIT 1',
      [email]
    );
    if (existing.rowCount) {
      throw new AuthServiceError('An account already exists for this email. Please sign in.', 409);
    }
    const pending = await client.query<{ last_otp_sent_at: Date }>(
      'SELECT last_otp_sent_at FROM pending_registrations WHERE email = $1 FOR UPDATE',
      [email]
    );
    if (
      pending.rows[0] &&
      Date.now() - new Date(pending.rows[0].last_otp_sent_at).getTime() < OTP_RESEND_DELAY_MS
    ) {
      throw new AuthServiceError('Wait one minute before requesting another verification code.', 429);
    }
    await client.query(
      `INSERT INTO pending_registrations
         (email, name, role, category, password_hash, otp_hash, otp_expires_at, otp_attempts, last_otp_sent_at)
       VALUES ($1, $2, $3, $4, $5, $6, now() + interval '10 minutes', 0, now())
       ON CONFLICT (email) DO UPDATE SET
         name = EXCLUDED.name,
         role = EXCLUDED.role,
         category = EXCLUDED.category,
         password_hash = EXCLUDED.password_hash,
         otp_hash = EXCLUDED.otp_hash,
         otp_expires_at = EXCLUDED.otp_expires_at,
         otp_attempts = 0,
         last_otp_sent_at = now()`,
      [email, name, role, category, passwordHash, otpHash]
    );
  });

  await sendMail({
    to: email,
    subject: 'Your SankalpSetu verification code',
    text: `Your verification code is ${otp}. It expires in 10 minutes. If you did not request this, ignore this email.`,
    html: `<p>Your SankalpSetu verification code is:</p><p style="font-size:24px;font-weight:bold;letter-spacing:5px">${otp}</p><p>This code expires in 10 minutes. If you did not request this, ignore this email.</p>`,
  });
  return {
    status: 202,
    body: { message: 'Verification code sent. Enter the code from your email to activate your account.' },
  };
}

export async function resendRegistrationOtp(
  body: Record<string, unknown>,
  remoteAddress: string
): Promise<AuthServiceResult> {
  assertDatabaseConfigured();
  const email = validateEmail(body.email);
  const otp = randomInt(0, 1000000).toString().padStart(6, '0');
  const otpHash = digest(otp, 'email-otp');
  const ip = getRemoteAddress(remoteAddress);
  const result = await transaction(async (client) => {
    await enforceEmailAndIpLimit(client, 'otp-resend', email, ip, 5, 60 * 60 * 1000, 20);
    const pending = await client.query<{ last_otp_sent_at: Date }>(
      'SELECT last_otp_sent_at FROM pending_registrations WHERE email = $1 FOR UPDATE',
      [email]
    );
    if (!pending.rows[0]) return false;
    if (Date.now() - new Date(pending.rows[0].last_otp_sent_at).getTime() < OTP_RESEND_DELAY_MS) {
      throw new AuthServiceError('Wait one minute before requesting another verification code.', 429);
    }
    await client.query(
      `UPDATE pending_registrations
       SET otp_hash = $2, otp_expires_at = now() + interval '10 minutes',
           otp_attempts = 0, last_otp_sent_at = now()
       WHERE email = $1`,
      [email, otpHash]
    );
    return true;
  });
  if (!result) {
    return { status: 202, body: { message: 'If registration is pending, a new code will be sent.' } };
  }
  await sendMail({
    to: email,
    subject: 'Your new SankalpSetu verification code',
    text: `Your new verification code is ${otp}. It expires in 10 minutes.`,
    html: `<p>Your new SankalpSetu verification code is:</p><p style="font-size:24px;font-weight:bold;letter-spacing:5px">${otp}</p><p>This code expires in 10 minutes.</p>`,
  });
  return { status: 202, body: { message: 'A new verification code has been sent.' } };
}

export async function verifyRegistration(
  body: Record<string, unknown>,
  remoteAddress: string
): Promise<AuthServiceResult> {
  assertDatabaseConfigured();
  const email = validateEmail(body.email);
  const otp = String(body.otp || '').trim();
  if (!/^\d{6}$/.test(otp)) {
    throw new AuthServiceError('Enter the six-digit verification code.', 400);
  }
  const ip = getRemoteAddress(remoteAddress);
  const result = await transaction(async (client) => {
    await enforceEmailAndIpLimit(client, 'otp-verify', email, ip, 10, 60 * 60 * 1000, 30);
    const pendingResult = await client.query<{
      name: string;
      role: RegisteredRole;
      category: string;
      password_hash: string;
      otp_hash: string;
      otp_expires_at: Date;
      otp_attempts: number;
    }>(
      `SELECT name, role, category, password_hash, otp_hash, otp_expires_at, otp_attempts
       FROM pending_registrations WHERE email = $1 FOR UPDATE`,
      [email]
    );
    const pending = pendingResult.rows[0];
    if (!pending) return { error: 'No pending registration was found. Please sign up again.' };
    if (new Date(pending.otp_expires_at).getTime() <= Date.now()) {
      await client.query('DELETE FROM pending_registrations WHERE email = $1', [email]);
      return { error: 'Verification code expired. Please sign up again.' };
    }
    if (pending.otp_attempts >= MAX_OTP_ATTEMPTS) {
      await client.query('DELETE FROM pending_registrations WHERE email = $1', [email]);
      return { error: 'Too many incorrect codes. Please sign up again.' };
    }
    const suppliedHash = Buffer.from(digest(otp, 'email-otp'), 'hex');
    const storedHash = Buffer.from(pending.otp_hash, 'hex');
    if (
      suppliedHash.length !== storedHash.length ||
      !timingSafeEqual(suppliedHash, storedHash)
    ) {
      await client.query(
        'UPDATE pending_registrations SET otp_attempts = otp_attempts + 1 WHERE email = $1',
        [email]
      );
      return { error: 'Verification code is incorrect.' };
    }

    const approvalStatus = pending.role === 'doctor' ? 'pending' : 'approved';
    const inserted = await client.query<UserRow>(
      `INSERT INTO users (uid, name, email, role, approval_status)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, uid, name, email, role, approval_status, created_at`,
      [`email-${randomUUID()}`, pending.name, email, pending.role, approvalStatus]
    );
    const user = inserted.rows[0];
    if (!user) {
      await client.query('DELETE FROM pending_registrations WHERE email = $1', [email]);
      return { error: 'An account already exists for this email. Please sign in.' };
    }
    await client.query(
      `INSERT INTO password_credentials (email, password_hash, email_verified, category)
       VALUES ($1, $2, true, $3)`,
      [email, pending.password_hash, pending.category]
    );
    await client.query('DELETE FROM pending_registrations WHERE email = $1', [email]);
    return {
      user: { ...user, category: pending.category } as UserRow,
      approvalPending: approvalStatus === 'pending',
    };
  });

  if ('error' in result) {
    throw new AuthServiceError(result.error, 400);
  }
  let welcomeEmailFailed = false;
  try {
    await sendMail({
      to: email,
      subject: 'Welcome to SankalpSetu',
      text: result.approvalPending
        ? `Hello ${result.user.name}, your email has been verified. Your doctor account is awaiting administrator approval.`
        : `Hello ${result.user.name}, your email has been verified and your SankalpSetu account is active.`,
      html: result.approvalPending
        ? `<p>Hello ${escapeHtml(result.user.name)},</p><p>Your email has been verified. Your doctor account is awaiting administrator approval.</p>`
        : `<p>Hello ${escapeHtml(result.user.name)},</p><p>Your email has been verified and your SankalpSetu account is active.</p>`,
    });
  } catch {
    welcomeEmailFailed = true;
  }
  if (result.approvalPending) {
    return {
      status: 202,
      body: {
        approvalPending: true,
        message: 'Your email is verified. Sign-in will be available after an administrator approves your doctor account.',
      },
    };
  }
  const session = toSession(result.user, 'email_jwt');
  session.body.message = welcomeEmailFailed
    ? 'Your account is active. We could not send the confirmation email right now.'
    : 'Your email is verified and your account is active.';
  return session;
}

export async function loginWithPassword(
  body: Record<string, unknown>,
  remoteAddress: string
): Promise<AuthServiceResult> {
  assertDatabaseConfigured();
  const email = validateEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!password || password.length > MAX_PASSWORD_LENGTH) {
    throw new AuthServiceError('Invalid email or password.', 401);
  }
  const ip = getRemoteAddress(remoteAddress);
  const result = await transaction(async (client) => {
    await enforceEmailAndIpLimit(client, 'login', email, ip, 10, 15 * 60 * 1000, 40);
    const query = await client.query<UserRow & { password_hash: string; email_verified: boolean }>(
      `SELECT u.id, u.uid, u.email, u.name, u.role, u.approval_status, c.category, u.created_at,
              c.password_hash, c.email_verified
       FROM users u JOIN password_credentials c ON c.email = u.email
       WHERE u.email = $1`,
      [email]
    );
    const user = query.rows[0];
    const passwordMatches = await verifyPassword(
      password,
      user?.password_hash ||
        'scrypt$16384$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'
    );
    if (!user || !passwordMatches || !user.email_verified) {
      return { error: 'Invalid email or password.' };
    }
    ensureDoctorAccountApproved(user.role, user.approval_status);
    if (body.role === 'admin' && email !== ADMIN_OFFICIAL_EMAIL) {
      return { error: 'Invalid email or password.' };
    }
    if (user.role === 'admin' && email !== ADMIN_OFFICIAL_EMAIL) {
      return { error: 'Invalid email or password.' };
    }
    return { user };
  });
  if ('error' in result) throw new AuthServiceError(result.error, 401);
  return toSession(result.user, 'email_jwt');
}

export async function requestPasswordReset(
  body: Record<string, unknown>,
  remoteAddress: string
): Promise<AuthServiceResult> {
  assertDatabaseConfigured();
  const email = validateEmail(body.email);
  const ip = getRemoteAddress(remoteAddress);
  const mailer = getMailer();
  const resetToken = randomBytes(32).toString('base64url');
  const tokenHash = digest(resetToken, 'password-reset');
  const resetUrl = getResetUrl(resetToken);
  const shouldSend = await transaction(async (client) => {
    await enforceEmailAndIpLimit(client, 'password-reset-request', email, ip, 5, 60 * 60 * 1000, 20);
    const user = await client.query<{ email: string }>(
      `SELECT email FROM password_credentials
       WHERE email = $1 AND email_verified = true AND email <> $2
       FOR UPDATE`,
      [email, ADMIN_OFFICIAL_EMAIL]
    );
    if (!user.rowCount) return false;
    await client.query(
      'DELETE FROM password_reset_tokens WHERE email = $1 AND used_at IS NULL',
      [email]
    );
    await client.query(
      `INSERT INTO password_reset_tokens (token_hash, email, expires_at)
       VALUES ($1, $2, now() + interval '30 minutes')`,
      [tokenHash, email]
    );
    return true;
  });

  if (shouldSend) {
    try {
      await mailer.transporter.sendMail({
        from: mailer.from,
        to: email,
        subject: 'Reset your SankalpSetu password',
        text: `Use this link within 30 minutes to reset your password: ${resetUrl}. If you did not request this, ignore this email.`,
        html: `<p>A password reset was requested for your SankalpSetu account.</p><p><a href="${escapeHtml(resetUrl)}">Reset password</a></p><p>This link expires in 30 minutes. If you did not request this, ignore this email.</p>`,
      });
    } catch (error) {
      await pool.query('DELETE FROM password_reset_tokens WHERE token_hash = $1', [tokenHash]);
      console.error(
        'Password reset email delivery failed:',
        error instanceof Error ? error.message : 'Unknown SMTP error'
      );
      throw new AuthServiceError('Unable to deliver the reset email. Please try again later.', 503);
    }
  }
  return {
    status: 202,
    body: { message: 'If a verified account exists for this email, a password reset link has been sent.' },
  };
}

export async function resetPassword(
  body: Record<string, unknown>,
  remoteAddress: string
): Promise<AuthServiceResult> {
  assertDatabaseConfigured();
  const token = String(body.token || '');
  if (token.length < 40 || token.length > 128) {
    throw new AuthServiceError('This reset link is invalid or expired.', 400);
  }
  const password = validatePassword(body.password);
  const passwordHash = await hashPassword(password);
  const ip = getRemoteAddress(remoteAddress);
  const result = await transaction(async (client) => {
    await enforceEmailAndIpLimit(client, 'password-reset-complete', digest(token, 'request-token'), ip, 10, 60 * 60 * 1000, 30);
    const tokenHash = digest(token, 'password-reset');
    const reset = await client.query<{ email: string }>(
      `SELECT email FROM password_reset_tokens
       WHERE token_hash = $1 AND expires_at > now() AND used_at IS NULL
       FOR UPDATE`,
      [tokenHash]
    );
    const resetRow = reset.rows[0];
    if (!resetRow || resetRow.email === ADMIN_OFFICIAL_EMAIL) return false;
    await client.query(
      `UPDATE password_credentials
       SET password_hash = $2, updated_at = now()
       WHERE email = $1 AND email_verified = true`,
      [resetRow.email, passwordHash]
    );
    await client.query(
      `UPDATE password_reset_tokens SET used_at = now()
       WHERE email = $1 AND used_at IS NULL`,
      [resetRow.email]
    );
    return true;
  });
  if (!result) throw new AuthServiceError('This reset link is invalid or expired.', 400);
  return {
    status: 200,
    body: { message: 'Password updated. You can now sign in with your new password.' },
  };
}

export async function authenticateFirebase(
  body: Record<string, unknown>
): Promise<AuthServiceResult> {
  assertDatabaseConfigured();
  const idToken = String(body.idToken || '');
  if (!idToken) throw new AuthServiceError('A verified sign-in token is required.', 401);
  let decoded;
  try {
    decoded = await adminAuth.verifyIdToken(idToken, true);
  } catch {
    throw new AuthServiceError('Social sign-in could not be verified. Please try again.', 401);
  }
  const email = validateEmail(decoded.email);
  if (decoded.email_verified !== true) {
    throw new AuthServiceError('Verify your email with the identity provider before continuing.', 403);
  }
  const providerIds: Record<string, AuthProviderType> = {
    'google.com': 'google',
    'github.com': 'github',
    'twitter.com': 'x',
    'apple.com': 'apple',
    'facebook.com': 'facebook',
  };
  const signInProvider = decoded.firebase?.sign_in_provider || '';
  const provider = providerIds[signInProvider];
  if (!provider || (body.provider && body.provider !== provider)) {
    throw new AuthServiceError('The selected social provider does not match this sign-in.', 401);
  }
  const role = resolveFirebaseRoleForVerifiedIdentity(
    email,
    body.role,
    signInProvider
  );
  const category = AUTH_CATEGORIES.has(String(body.category || ''))
    ? String(body.category)
    : 'All Categories';
  const user = await transaction(async (client) => {
    const existing = await client.query<UserRow>(
      `SELECT u.id, u.uid, u.email, u.name, u.role, u.approval_status, c.category, u.created_at
       FROM users u LEFT JOIN password_credentials c ON c.email = u.email
       WHERE u.email = $1 FOR UPDATE OF u`,
      [email]
    );
    if (existing.rows[0]) {
      const current = existing.rows[0];
      if (current.role === 'admin' && role !== 'admin') {
        throw new AuthServiceError('This account is restricted to the primary admin identity.', 403);
      }
      ensureDoctorAccountApproved(current.role, current.approval_status);
      if (role === 'admin' && current.role !== 'admin') {
        throw new AuthServiceError(
          'The primary admin account must be initialized before Google sign-in.',
          403
        );
      }
      return { ...current, category: current.category || category };
    }
    if (role === 'admin') {
      throw new AuthServiceError(
        'The primary admin account must be initialized before Google sign-in.',
        403
      );
    }
    const approvalStatus = role === 'doctor' ? 'pending' : 'approved';
    const inserted = await client.query<UserRow>(
      `INSERT INTO users (uid, name, email, role, approval_status)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO NOTHING
       RETURNING id, uid, email, name, role, approval_status, created_at`,
      [decoded.uid, decoded.name || email.split('@')[0], email, role, approvalStatus]
    );
    if (!inserted.rows[0]) {
      throw new AuthServiceError('This account could not be created. Please try again.', 409);
    }
    return {
      ...inserted.rows[0],
      category,
      approvalPending: approvalStatus === 'pending',
    };
  });
  if ('approvalPending' in user && user.approvalPending) {
    return {
      status: 202,
      body: {
        approvalPending: true,
        message: 'Your doctor account is awaiting administrator approval before sign-in.',
      },
    };
  }
  return toSession(user, provider);
}

export async function bootstrapAdminFromEnvironment(): Promise<void> {
  assertDatabaseConfigured();
  const password = validatePassword(getRequiredServerEnv('ADMIN_LOGIN_PASSWORD'));
  const passwordHash = await hashPassword(password);
  await transaction(async (client) => {
    const existingCredentials = await client.query(
      'SELECT 1 FROM password_credentials WHERE email = $1 FOR UPDATE',
      [ADMIN_OFFICIAL_EMAIL]
    );
    if (existingCredentials.rowCount) {
      throw new AuthServiceError('The administrator account has already been bootstrapped.', 409);
    }
    const existingUser = await client.query<UserRow>(
      'SELECT id, uid, email, name, role, created_at FROM users WHERE email = $1 FOR UPDATE',
      [ADMIN_OFFICIAL_EMAIL]
    );
    let admin = existingUser.rows[0];
    if (admin) {
      await client.query(
        `UPDATE users SET name = $2, role = 'admin' WHERE email = $1`,
        [ADMIN_OFFICIAL_EMAIL, 'Danish Khan']
      );
      admin = { ...admin, name: 'Danish Khan', role: 'admin' };
    } else {
      const inserted = await client.query<UserRow>(
        `INSERT INTO users (uid, name, email, role)
         VALUES ($1, $2, $3, 'admin')
         RETURNING id, uid, email, name, role, created_at`,
        [`admin-${randomUUID()}`, 'Danish Khan', ADMIN_OFFICIAL_EMAIL]
      );
      admin = inserted.rows[0];
    }
    await client.query(
      `INSERT INTO password_credentials (email, password_hash, email_verified, category)
       VALUES ($1, $2, true, 'All Categories')`,
      [admin.email, passwordHash]
    );
  });
}
