-- Alert bookkeeping lives alongside the latest result for each monitor.
-- consecutive_failures resets to 0 on a successful check.
-- down_since is set on the first failure and cleared on recovery.
-- alerted_down is 1 once a down alert has been sent, until recovery.
-- last_alert_at drives the hourly reminder while a service stays down.
ALTER TABLE monitor_state ADD COLUMN consecutive_failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE monitor_state ADD COLUMN down_since INTEGER;
ALTER TABLE monitor_state ADD COLUMN alerted_down INTEGER NOT NULL DEFAULT 0;
ALTER TABLE monitor_state ADD COLUMN last_alert_at INTEGER;
