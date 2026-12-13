const { permissions, rolePermissions } = require('./002_seed_admin');

async function up(connection) {
    await connection.execute(`
        CREATE TABLE IF NOT EXISTS open_source_contributions (
            id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
            repository VARCHAR(255) NOT NULL,
            title VARCHAR(255) NOT NULL,
            description VARCHAR(4000) NOT NULL,
            pr_url VARCHAR(512) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL UNIQUE,
            status ENUM('open', 'merged', 'closed') NOT NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);

    for (const permission of permissions.filter(([, resource]) => resource === 'contributions')) {
        await connection.execute(`
            INSERT INTO admin_permissions (name, resource, action, description)
            VALUES (?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE description = VALUES(description)
        `, permission);
        const name = permission[0];
        for (const [role, names] of Object.entries<string[]>(rolePermissions)) {
            if (names.includes(name)) {
                await connection.execute(`
                    INSERT IGNORE INTO admin_role_permissions (role, permission_id)
                    SELECT ?, id FROM admin_permissions WHERE name = ?
                `, [role, name]);
            }
        }
    }
}

module.exports = { up };
export {};
