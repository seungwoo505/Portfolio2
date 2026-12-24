ALTER TABLE visitor_stats
    ADD COLUMN IF NOT EXISTS legacy_request_id BINARY(16) NULL,
    ADD COLUMN IF NOT EXISTS legacy_ip_id BINARY(16) NULL,
    ADD UNIQUE INDEX IF NOT EXISTS uq_visitor_legacy_request (legacy_request_id);
