ALTER TABLE donations
  ADD COLUMN IF NOT EXISTS return_duration_months integer NOT NULL DEFAULT 12,
  ADD COLUMN IF NOT EXISTS repayment_day integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'donations_repayment_day_range'
  ) THEN
    ALTER TABLE donations
      ADD CONSTRAINT donations_repayment_day_range
      CHECK (repayment_day IS NULL OR repayment_day BETWEEN 1 AND 28);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS recycle_bin_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  label text NOT NULL,
  snapshot jsonb NOT NULL,
  deleted_by text NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  restored_at timestamptz
);

CREATE INDEX IF NOT EXISTS recycle_bin_entries_deleted_at_idx
  ON recycle_bin_entries (deleted_at DESC)
  WHERE restored_at IS NULL;
