ALTER TABLE releases ADD COLUMN notify_subscribers INTEGER NOT NULL DEFAULT 1 CHECK (notify_subscribers IN (0, 1));
