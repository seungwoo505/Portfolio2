const { executeQuery, executeQuerySingle, executeTransaction, executeConnectionQuery, executeConnectionQuerySingle } = require('../db-utils');
const { requireCreatedRecord } = require('../db-utils/created-record');
const { createUniqueSlug, withSlugRetry } = require('../../utils/slug');
const { getById } = require('./queries');

const createTagSlug = async ({ name, slug, id = null }) => (
    await createUniqueSlug({
        value: name,
        providedSlug: slug,
        fallback: 'tag',
        maxLength: 120,
        exists: async candidate => {
            const query = id
                ? 'SELECT id FROM tags WHERE slug = ? AND id != ? LIMIT 1'
                : 'SELECT id FROM tags WHERE slug = ? LIMIT 1';
            const params = id ? [candidate, id] : [candidate];
            return !!(await executeQuerySingle(query, params));
        }
    })
);

const create = async (data, { returnRecord = false } = {}) => withSlugRetry('tags', async insert => {
    const { name, slug, description, color = null, type = 'general' } = data;
    const finalSlug = await createTagSlug({ name, slug });
    const cleanParams = [
        name,
        finalSlug,
        description === undefined ? null : description,
        color,
        type
    ];

    const query = `
        INSERT INTO tags (name, slug, description, color, type)
        VALUES (?, ?, ?, ?, ?)
    `;
    if (!returnRecord) return (await insert(() => executeQuery(query, cleanParams))).insertId;

    return await executeTransaction(async connection => {
        const { insertId } = await insert(() => executeConnectionQuery(connection, query, cleanParams));
        const record = await getById(insertId, executeConnectionQuerySingle.bind(null, connection));
        return requireCreatedRecord(record);
    });
});

const update = async (id, data) => {
    const { name, slug, description, color, type } = data;
    let finalSlug = null;

    if (slug !== undefined) {
        finalSlug = await createTagSlug({ name, slug, id });
    }

    const updateFields = [];
    const updateValues = [];

    if (name !== undefined) {
        updateFields.push('name = ?');
        updateValues.push(name);
    }
    if (slug !== undefined) {
        updateFields.push('slug = ?');
        updateValues.push(finalSlug);
    }
    if (description !== undefined) {
        updateFields.push('description = ?');
        updateValues.push(description);
    }
    if (color !== undefined) {
        updateFields.push('color = ?');
        updateValues.push(color);
    }
    if (type !== undefined) {
        updateFields.push('type = ?');
        updateValues.push(type);
    }

    if (updateFields.length === 0) {
        return await getById(id);
    }

    updateFields.push('updated_at = NOW()');
    updateValues.push(id);

    const query = `UPDATE tags SET ${updateFields.join(', ')} WHERE id = ?`;
    return await executeTransaction(async connection => {
        await executeConnectionQuery(connection, query, updateValues);
        return await getById(id, executeConnectionQuerySingle.bind(null, connection));
    });
};

const deleteTag = async (id) => {
    await executeTransaction(async connection => {
        await executeConnectionQuery(connection, 'DELETE FROM tag_usage WHERE tag_id = ?', [id]);
        await executeConnectionQuery(connection, 'DELETE FROM tags WHERE id = ?', [id]);
    });
};

module.exports = {
    create,
    createTagSlug,
    delete: deleteTag,
    update
};
export {};
