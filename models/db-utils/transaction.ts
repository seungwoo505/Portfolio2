const db = require('../../db');

const executeTransaction = async (callback) => {
    const connection = await db.getConnection();
    let reusable = true;

    try {
        await connection.beginTransaction();
        const result = await callback(connection);
        await connection.commit();
        return result;
    } catch (error) {
        try {
            await connection.rollback();
        } catch {
            reusable = false;
        }
        throw error;
    } finally {
        if (reusable) connection.release();
        else connection.destroy();
    }
};

module.exports = {
    executeTransaction
};
export {};
