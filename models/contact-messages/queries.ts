import { matchColumns } from '../../utils/sql-search';

const { executeConnectionQuerySingle, executeQuery, executeQuerySingle } = require('../db-utils');

const contactFilter = ({ unread = null, search = '' } = {}) => {
    const conditions = [];
    const values = [];
    if (unread === true) conditions.push('(is_read = FALSE OR is_read IS NULL)');
    if (unread === false) conditions.push('is_read = TRUE');
    if (search) {
        const { condition, params } = matchColumns(['name', 'email', 'subject', 'message'], search);
        conditions.push(condition);
        values.push(...params);
    }
    return { where: conditions.length ? 'WHERE ' + conditions.join(' AND ') : '', values };
};

const getAll = async (limit = 50, offset = 0, filters = {}) => {
    const { where, values } = contactFilter(filters);
    return await executeQuery(`
        SELECT * FROM contact_messages
        ${where}
        ORDER BY created_at DESC, id DESC
        LIMIT ? OFFSET ?
    `, [...values, limit, offset]);
};

const getById = async (id, connection?) => {
    const query = 'SELECT * FROM contact_messages WHERE id = ?';
    return connection
        ? await executeConnectionQuerySingle(connection, query, [id])
        : await executeQuerySingle(query, [id]);
};

const getUnread = async (limit = 50, offset = 0) => getAll(limit, offset, { unread: true });

const countAll = async (filters = {}) => {
    const { where, values } = contactFilter(filters);
    const result = await executeQuerySingle(`
        SELECT COUNT(*) AS total FROM contact_messages ${where}
    `, values);

    return Number(result?.total || 0);
};

const getByEmail = async (email, limit = 10) => (
    await executeQuery(`
        SELECT * FROM contact_messages 
        WHERE email = ?
        ORDER BY created_at DESC, id DESC
        LIMIT ?
    `, [email, limit])
);

const search = async (searchTerm, limit = 50) => getAll(limit, 0, { search: searchTerm });

module.exports = {
    countAll,
    getAll,
    getByEmail,
    getById,
    getUnread,
    search
};
export {};
