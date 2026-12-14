-- Run metadata streamed by the Python tracking hook (`ml_train/tracking.py`).
-- `stage` is the pipeline stage (e.g. coarse_search) and `remaining_balance_usd`
-- is the spend ledger balance reported with each `/api/ingest` flush.

ALTER TABLE runs ADD COLUMN stage TEXT;
ALTER TABLE runs ADD COLUMN remaining_balance_usd REAL;

-- The Python engine stores uppercase statuses (RUNNING/COMPLETED/PRUNED/...),
-- while the Worker contract is lowercase. Normalize any rows written before
-- this contract existed and collapse PROMOTED into COMPLETED.
UPDATE runs SET status = lower(status) WHERE status IS NOT NULL AND status <> lower(status);
UPDATE runs SET status = 'completed' WHERE status = 'promoted';
