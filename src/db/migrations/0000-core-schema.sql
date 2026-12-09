CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY,
  uid text NOT NULL UNIQUE,
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  role text NOT NULL DEFAULT 'donor',
  approval_status text NOT NULL DEFAULT 'approved',
  created_at timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS organizations (
  id serial PRIMARY KEY,
  name text NOT NULL,
  registration_no text NOT NULL UNIQUE,
  tax_exemption_80g text NOT NULL,
  verified boolean NOT NULL DEFAULT false,
  owner_id integer NOT NULL REFERENCES users(id),
  created_at timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS campaigns (
  id serial PRIMARY KEY,
  organization_id integer NOT NULL REFERENCES organizations(id),
  title text NOT NULL,
  slug text NOT NULL UNIQUE,
  category text NOT NULL,
  location text NOT NULL,
  applicant_name text NOT NULL DEFAULT 'Gram Panchayat Beneficiary',
  document_type text NOT NULL DEFAULT 'Aadhaar Card & Gram Panchayat Praman Patra',
  document_id text NOT NULL DEFAULT 'DOC-GP-2026-001',
  document_verified boolean NOT NULL DEFAULT true,
  return_option text NOT NULL DEFAULT 'monthly',
  return_duration_months integer NOT NULL DEFAULT 12,
  description text NOT NULL,
  impact_line text NOT NULL,
  unit_cost integer NOT NULL,
  unit_impact text NOT NULL,
  goal_amount integer NOT NULL,
  raised_amount integer NOT NULL DEFAULT 0,
  donor_count integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'live',
  verified boolean NOT NULL DEFAULT true,
  deadline text NOT NULL,
  theme_key text NOT NULL DEFAULT 'water',
  created_at timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS doctors (
  id serial PRIMARY KEY,
  name text NOT NULL,
  qualification text NOT NULL,
  specialization text NOT NULL,
  reg_number text NOT NULL UNIQUE,
  village_center text NOT NULL,
  phone text NOT NULL,
  fee integer NOT NULL DEFAULT 300,
  available boolean NOT NULL DEFAULT true,
  created_at timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS donations (
  id serial PRIMARY KEY,
  campaign_id integer NOT NULL REFERENCES campaigns(id),
  donor_id integer REFERENCES users(id),
  donor_name text NOT NULL,
  donor_email text NOT NULL,
  donor_phone text NOT NULL,
  pan_number text,
  amount integer NOT NULL,
  return_option text NOT NULL DEFAULT 'directly',
  return_duration_months integer NOT NULL DEFAULT 12,
  repayment_day integer,
  status text NOT NULL DEFAULT 'pending',
  payment_method text NOT NULL DEFAULT 'upi',
  gateway_mode text NOT NULL DEFAULT 'razorpay_test',
  gateway_order_id text NOT NULL UNIQUE,
  gateway_payment_id text UNIQUE,
  receipt_no text UNIQUE,
  idempotency_key text NOT NULL UNIQUE,
  created_at timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS blood_donations (
  id serial PRIMARY KEY,
  donor_name text NOT NULL,
  blood_group text NOT NULL,
  request_type text NOT NULL DEFAULT 'donate_blood',
  village_name text NOT NULL,
  phone text NOT NULL,
  age integer NOT NULL DEFAULT 28,
  doctor_id integer REFERENCES doctors(id),
  doctor_name text,
  appointment_date text NOT NULL,
  custom_fee_paid integer NOT NULL DEFAULT 0,
  document_id text NOT NULL DEFAULT 'AADHAAR-VERIFIED',
  status text NOT NULL DEFAULT 'verified',
  notes text,
  created_at timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS campaign_updates (
  id serial PRIMARY KEY,
  campaign_id integer NOT NULL REFERENCES campaigns(id),
  title text NOT NULL,
  body text NOT NULL,
  created_at timestamp DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id serial PRIMARY KEY,
  actor_name text NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  target_type text NOT NULL,
  target_id integer NOT NULL,
  details text NOT NULL,
  created_at timestamp DEFAULT now()
);
