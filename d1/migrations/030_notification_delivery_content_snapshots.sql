-- Migration 030: Preserve the exact notification content selected for each run.
ALTER TABLE notification_delivery_runs ADD COLUMN selected_title TEXT;
ALTER TABLE notification_delivery_runs ADD COLUMN selected_body TEXT;
