CREATE TABLE IF NOT EXISTS media_files (
    filename VARCHAR(75) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    size_bytes INT UNSIGNED NOT NULL,
    preview_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    br_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin,
    video_sha256 CHAR(64) CHARACTER SET ascii COLLATE ascii_bin,
    unused_since DATETIME(6),
    created_at DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    INDEX idx_media_expiry (unused_since)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS media_usage (
    owner_type ENUM('project','blog','profile','settings') NOT NULL,
    owner_key VARCHAR(120) NOT NULL,
    filename VARCHAR(75) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    PRIMARY KEY (owner_type, owner_key, filename),
    INDEX idx_media_filename (filename),
    CONSTRAINT fk_media_usage FOREIGN KEY (filename) REFERENCES media_files(filename) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
