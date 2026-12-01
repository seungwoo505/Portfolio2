const { executeConnectionQuery, executeConnectionQuerySingle, executeQuery, executeTransaction } = require('../db-utils');
const { requireCreatedRecord } = require('../db-utils/created-record');
const { getById } = require('./queries');

const create = async (data) => {
    const { title, description = null, icon = null, category, display_order = 0 } = data;
    const query = `
        INSERT INTO interests (title, description, icon, category, display_order, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, NOW(), NOW())
    `;
    return await executeTransaction(async connection => {
        const { insertId } = await executeConnectionQuery(connection, query, [title, description, icon, category, display_order]);
        const record = await getById(insertId, executeConnectionQuerySingle.bind(null, connection));
        return requireCreatedRecord(record);
    });
};

const update = async (id, data) => {
    const allowedFields = {
        title: data.title,
        description: data.description,
        icon: data.icon,
        category: data.category,
        display_order: data.display_order
    };
    const updateFields = [];
    const updateValues = [];

    for (const [field, value] of Object.entries(allowedFields)) {
        if (value !== undefined) {
            updateFields.push(`${field} = ?`);
            updateValues.push(value);
        }
    }

    if (updateFields.length === 0) {
        return await getById(id);
    }

    updateFields.push('updated_at = NOW()');
    updateValues.push(id);

    const query = `UPDATE interests SET ${updateFields.join(', ')} WHERE id = ?`;
    return await executeTransaction(async connection => {
        await executeConnectionQuery(connection, query, updateValues);
        return await getById(id, executeConnectionQuerySingle.bind(null, connection));
    });
};

const deleteInterest = async (id) => {
    await executeQuery('DELETE FROM interests WHERE id = ?', [id]);
    return { success: true };
};

const updateOrder = async (id, display_order) => {
    const query = `
        UPDATE interests
        SET display_order = ?, updated_at = NOW()
        WHERE id = ?
    `;
    await executeQuery(query, [display_order, id]);
    return await getById(id);
};

module.exports = {
    create,
    delete: deleteInterest,
    update,
    updateOrder
};
export {};
