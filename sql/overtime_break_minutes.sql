-- OT break duration: 30 minutes for every 5 consecutive hours (Employment Act 1955).
-- Run once. Existing claims get 0 (no break recorded).
ALTER TABLE overtime ADD COLUMN break_minutes INT NOT NULL DEFAULT 0;
