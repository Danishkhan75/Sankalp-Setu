CREATE TABLE IF NOT EXISTS password_credentials (
  email text PRIMARY KEY REFERENCES users(email) ON DELETE CASCADE,
  password_hash text NOT NULL,
  email_verified boolean NOT NULL DEFAULT false,
  category text NOT NULL DEFAULT 'All Categories',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pending_registrations (
  email text PRIMARY KEY,
  name text NOT NULL,
  role text NOT NULL CHECK (role IN ('donor', 'fundraiser', 'user')),
  category text NOT NULL,
  password_hash text NOT NULL,
  otp_hash text NOT NULL,
  otp_expires_at timestamptz NOT NULL,
  otp_attempts integer NOT NULL DEFAULT 0,
  last_otp_sent_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS password_reset_tokens (
  token_hash text PRIMARY KEY,
  email text NOT NULL REFERENCES password_credentials(email) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz
);

CREATE INDEX IF NOT EXISTS password_reset_tokens_email_idx
  ON password_reset_tokens(email);

CREATE TABLE IF NOT EXISTS auth_rate_limits (
  bucket_hash text PRIMARY KEY,
  attempts integer NOT NULL DEFAULT 0,
  window_started_at timestamptz NOT NULL DEFAULT now()
);
