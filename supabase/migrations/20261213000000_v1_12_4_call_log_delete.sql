-- v1.12.4: delete call history per person + missed-call counter. Safe to run more than once.
ALTER TABLE call_log ADD COLUMN IF NOT EXISTS caller_hidden INTEGER NOT NULL DEFAULT 0;
ALTER TABLE call_log ADD COLUMN IF NOT EXISTS callee_hidden INTEGER NOT NULL DEFAULT 0;
ALTER TABLE call_log ADD COLUMN IF NOT EXISTS seen INTEGER NOT NULL DEFAULT 0;
NOTIFY pgrst, 'reload schema';
