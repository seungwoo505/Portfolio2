CREATE TABLE IF NOT EXISTS visitor_stats (
    id INT AUTO_INCREMENT PRIMARY KEY,
    page_url VARCHAR(500),
    country VARCHAR(2),
    city VARCHAR(100),
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_date (created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE visitor_stats
    ADD COLUMN IF NOT EXISTS visitor_id BINARY(16) NULL,
    ADD COLUMN IF NOT EXISTS event_id BINARY(16) NULL,
    ADD COLUMN IF NOT EXISTS source VARCHAR(24) CHARACTER SET ascii NULL,
    ADD COLUMN IF NOT EXISTS device VARCHAR(12) CHARACTER SET ascii NULL,
    ADD COLUMN IF NOT EXISTS ip_address VARBINARY(16) NULL,
    ADD COLUMN IF NOT EXISTS ip_expires_at DATETIME NULL,
    ADD UNIQUE INDEX IF NOT EXISTS uq_visitor_event (event_id),
    ADD INDEX IF NOT EXISTS idx_visitor_country_date (country, created_at, visitor_id),
    ADD INDEX IF NOT EXISTS idx_visitor_ip_expiry (ip_expires_at);
