# Authentication setup

The application uses PostgreSQL-backed accounts and sends verification and reset
messages through SMTP. Authentication fails closed when the database or required
email configuration is unavailable; there is no production OTP bypass.

## Required configuration

Set these server-side environment variables in the deployment secret manager:

- `SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`
- `SQL_SSL` is optional: local PostgreSQL defaults to disabled and remote hosts
  default to TLS; set it to `false` or `true` to override.
- `JWT_SECRET` and `AUTH_TOKEN_PEPPER` (use independent, randomly generated values)
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`
- `APP_URL` (the public HTTPS origin used in password-reset links)
- `ADMIN_LOGIN_PASSWORD` (only needed for the one-time administrator bootstrap)

For Firebase social sign-in, configure the public `VITE_FIREBASE_*` web settings
and give the server Firebase Admin credentials through Application Default
Credentials, with `FIREBASE_PROJECT_ID` set when required by the deployment.

Never put server secrets in `VITE_*` variables, source files, or client responses.

## First-time database and administrator setup

1. Run `npm run db:migrate-auth` to create the core application tables and apply
   the ordered authentication, payment, recycle-bin, and doctor-approval migrations.
2. Set `ADMIN_LOGIN_PASSWORD` in the server environment and run
   `npm run auth:bootstrap-admin` once from a trusted server/administrative
   environment. The command creates or initializes only the fixed authorized
   administrator identity and refuses to overwrite an existing credential.
3. Remove `ADMIN_LOGIN_PASSWORD` from the process environment after bootstrap if
   it is not needed for later controlled deployments.

The bootstrap command is a local CLI operation, not a public HTTP endpoint.
The primary administrator can sign in with the authorized password or the
allowlisted Google account. Google admin sign-in requires a server-verified,
email-verified Firebase ID token and an already initialized admin account.
Public signup and password-reset flows remain unavailable to the administrator.

## Account behavior

New password accounts stay pending until the emailed six-digit code is
successfully verified. Codes expire after 10 minutes, are stored as keyed
digests, have a bounded number of attempts, and can be resent after a cooldown.
Password-reset links expire after 30 minutes and are single-use.

Successful login sessions are delivered in an HttpOnly, SameSite cookie; the
JWT is not stored in browser local storage or returned in the JSON response.

Donor, fundraiser, and user accounts can be registered independently with
distinct email addresses. Doctor registration is also available, but verifying
the email does not grant a session: the account remains pending until the
allowlisted administrator approves it in the registered-accounts dashboard.
Password and Google sign-in are both blocked while approval is pending.
Approved doctor accounts do not receive administrator or medical-directory
management permissions.
