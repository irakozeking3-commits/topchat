-- Speeds up the payment polling query without indexing completed payments.
-- Existing payments and payment state are preserved.
CREATE INDEX IF NOT EXISTS idx_payments_pending_poll
  ON payments (last_checked_at, created_at)
  WHERE status = 'pending';
