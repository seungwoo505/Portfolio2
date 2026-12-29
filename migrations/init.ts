const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const logger = require('../log');

const migrationsDir = __dirname;

const createConnection = () => mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3300),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_SCHEMA || 'portfolio_db',
    charset: 'utf8mb4',
    multipleStatements: false,
    timezone: 'Z'
});

const splitSqlStatements = (sql) => (
    sql
        .split(';')
        .map((statement) => statement.trim())
        .filter((statement) => statement && !statement.startsWith('--'))
);

const ensureMigrationTable = async (connection) => {
    // MariaDB는 기존 테이블에도 CREATE TABLE IF NOT EXISTS 실행 시 CREATE 권한을 검사한다.
    const [existing] = await connection.execute(`
        SELECT 1 AS present FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'schema_migrations' AND TABLE_TYPE = 'BASE TABLE'
    `);
    if (existing.length) return;
    await connection.execute(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL UNIQUE,
            applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    `);
};

const isApplied = async (connection, name) => {
    // TypeScript 전환 전의 JavaScript 적용 이력도 동일 마이그레이션으로 취급한다.
    const names = /\.(js|ts)$/.test(name)
        ? [name.replace(/\.(js|ts)$/, '.js'), name.replace(/\.(js|ts)$/, '.ts')]
        : [name];
    const [rows] = await connection.execute(
        `SELECT id FROM schema_migrations WHERE name IN (${names.map(() => '?').join(', ')}) LIMIT 1`,
        names
    );
    return rows.length > 0;
};

const markApplied = async (connection, name) => {
    await connection.execute(
        'INSERT INTO schema_migrations (name) VALUES (?)',
        [name]
    );
};

const runSqlMigration = async (connection, filePath) => {
    const sql = fs.readFileSync(filePath, 'utf8');
    const statements = splitSqlStatements(sql);

    for (const statement of statements) {
        await connection.execute(statement);
    }
};

const runJsMigration = async (connection, filePath) => {
    const migration = require(filePath);
    if (typeof migration.up !== 'function') {
        throw new Error(`${path.basename(filePath)} 파일은 up(connection) 함수를 export해야 합니다.`);
    }
    await migration.up(connection, logger);
};

const getMigrationFiles = () => {
    const files = fs.readdirSync(migrationsDir)
        .filter((name) => /^\d+_.+\.(sql|js|ts)$/.test(name));
    const names = new Set(files);
    return files
        .filter((name) => !name.endsWith('.js') || !names.has(name.replace(/\.js$/, '.ts')))
        .sort((a, b) => a.localeCompare(b));
};

async function runMigration(only?: string) {
    const connection = await createConnection();

    try {
        const available = getMigrationFiles();
        if (only !== undefined && !available.includes(only)) throw new Error('마이그레이션 파일명을 확인해 주세요.');
        await ensureMigrationTable(connection);
        const files = only === undefined ? available : [only];

        for (const fileName of files) {
            if (await isApplied(connection, fileName)) {
                logger.info('마이그레이션 건너뜀', { migration: fileName });
                continue;
            }

            const filePath = path.join(migrationsDir, fileName);
            logger.info('마이그레이션 적용 시작', { migration: fileName });

            if (fileName.endsWith('.sql')) {
                await runSqlMigration(connection, filePath);
            } else {
                await runJsMigration(connection, filePath);
            }

            await markApplied(connection, fileName);
            logger.info('마이그레이션 적용 완료', { migration: fileName });
        }
    } finally {
        await connection.end();
    }
}

module.exports = {
    runMigration
};
export {};
