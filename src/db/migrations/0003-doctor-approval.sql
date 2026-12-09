ALTER TABLE users
  ADD COLUMN IF NOT EXISTS approval_status text NOT NULL DEFAULT 'approved';

ALTER TABLE users
  DROP CONSTRAINT IF EXISTS users_approval_status_check;

ALTER TABLE users
  ADD CONSTRAINT users_approval_status_check
  CHECK (approval_status IN ('pending', 'approved'));

ALTER TABLE pending_registrations
  DROP CONSTRAINT IF EXISTS pending_registrations_role_check;

ALTER TABLE pending_registrations
  ADD CONSTRAINT pending_registrations_role_check
  CHECK (role IN ('donor', 'fundraiser', 'user', 'doctor'));
