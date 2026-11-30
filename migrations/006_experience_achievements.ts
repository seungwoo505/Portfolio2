module.exports = {
    async up(connection) {
        const [rows] = await connection.execute(`
            SELECT 1
            FROM INFORMATION_SCHEMA.COLUMNS
            WHERE TABLE_SCHEMA = DATABASE()
              AND TABLE_NAME = 'experiences'
              AND COLUMN_NAME = 'achievements'
            LIMIT 1
        `);
        if (rows.length === 0) {
            await connection.execute('ALTER TABLE experiences ADD COLUMN achievements JSON NULL');
        }
    }
};
export {};
