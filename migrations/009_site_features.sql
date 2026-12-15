CREATE TABLE IF NOT EXISTS admin_totp (
    admin_id INT PRIMARY KEY,
    encrypted_secret VARCHAR(512) NOT NULL,
    pending_session CHAR(36),
    pending_until DATETIME,
    enabled_at DATETIME,
    last_counter BIGINT,
    recovery_hashes TEXT,
    CONSTRAINT fk_totp_admin FOREIGN KEY (admin_id) REFERENCES admin_users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS blog_comments (
    id INT AUTO_INCREMENT PRIMARY KEY,
    post_id INT NOT NULL,
    author VARCHAR(40) NOT NULL,
    body TEXT NOT NULL,
    status ENUM('pending', 'approved', 'hidden') NOT NULL DEFAULT 'pending',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_blog_comments_post_status (post_id, status, id),
    INDEX idx_blog_comments_status (status, id),
    CONSTRAINT fk_blog_comments_post FOREIGN KEY (post_id) REFERENCES blog_posts(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
