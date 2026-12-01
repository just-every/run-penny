ALTER TABLE accounts ADD COLUMN arr_cents INTEGER CHECK (arr_cents IS NULL OR (typeof(arr_cents) = 'integer' AND arr_cents BETWEEN 0 AND 9007199254740991));
ALTER TABLE accounts ADD COLUMN mrr_cents INTEGER CHECK (mrr_cents IS NULL OR (typeof(mrr_cents) = 'integer' AND mrr_cents BETWEEN 0 AND 9007199254740991));
