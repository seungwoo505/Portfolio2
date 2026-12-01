const { executeConnectionQuery, executeConnectionQuerySingle, executeQuery, executeTransaction } = require('../db-utils');
const { requireCreatedRecord } = require('../db-utils/created-record');
const { getById } = require('./queries');
const {
    hasOwn,
    normalizeNullableValue
} = require('./mappers');

const allowedUpdateFields = [
    'type',
    'title',
    'company_or_institution',
    'location',
    'description',
    'start_date',
    'end_date',
    'is_current',
    'display_order',
    'achievements'
];

const create = async (data, { returnRecord = false } = {}) => {
    const {
        type,
        title,
        company_or_institution,
        location,
        description,
        start_date,
        end_date,
        is_current,
        display_order,
        achievements
    } = data;

    const params = [
        type,
        title,
        company_or_institution,
        location,
        description,
        start_date,
        end_date,
        is_current,
        display_order,
        JSON.stringify(achievements)
    ].map(value => normalizeNullableValue(value) ?? null);

    const query = `
        INSERT INTO experiences (
            type,
            title,
            company_or_institution,
            location,
            description,
            start_date,
            end_date,
            is_current,
            display_order,
            achievements
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;
    if (!returnRecord) return (await executeQuery(query, params)).insertId;

    return await executeTransaction(async connection => {
        const { insertId } = await executeConnectionQuery(connection, query, params);
        const record = await getById(insertId, executeConnectionQuerySingle.bind(null, connection));
        return requireCreatedRecord(record);
    });
};

const update = async (id, data) => {
    const updateFields = [];
    const updateValues = [];

    for (const field of allowedUpdateFields) {
        if (hasOwn(data, field) && data[field] !== undefined) {
            updateFields.push(`${field} = ?`);
            updateValues.push(field === 'achievements' ? JSON.stringify(data[field]) : normalizeNullableValue(data[field]));
        }
    }

    if (updateFields.length === 0) {
        return await getById(id);
    }

    updateFields.push('updated_at = NOW()');
    updateValues.push(id);

    const query = `UPDATE experiences SET ${updateFields.join(', ')} WHERE id = ?`;
    return await executeTransaction(async connection => {
        await executeConnectionQuery(connection, query, updateValues);
        return await getById(id, executeConnectionQuerySingle.bind(null, connection));
    });
};

const deleteExperience = async (id) => {
    await executeQuery('DELETE FROM experiences WHERE id = ?', [id]);
};

const updateDisplayOrder = async (id, displayOrder) => {
    await executeQuery(
        'UPDATE experiences SET display_order = ?, updated_at = NOW() WHERE id = ?',
        [displayOrder, id]
    );
};

module.exports = {
    allowedUpdateFields,
    create,
    delete: deleteExperience,
    update,
    updateDisplayOrder
};
export {};
