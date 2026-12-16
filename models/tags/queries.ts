const { executeQuery, executeQuerySingle } = require('../db-utils');

const getAll = async ({ type = null } = {}) => {
    let query = `SELECT * FROM tags`;
    const params = [];
    if (type) {
        query += ` WHERE type = ?`;
        params.push(type);
    }
    query += ` ORDER BY usage_count DESC, name ASC`;
    return await executeQuery(query, params);
};

const getPublicPopular = async (limit, type) => {
    const project = type === 'project';
    const params: any[] = [project ? 'project' : 'blog_post'];
    if (type) params.push(type);
    params.push(limit);
    const rows = await executeQuery(`
        SELECT t.id, t.name, t.slug, t.description, t.color, t.type, t.created_at, t.updated_at, u.usage_count
        FROM tags t
        INNER JOIN (
            SELECT tu.tag_id, COUNT(DISTINCT tu.content_id) AS usage_count
            FROM tag_usage tu
            INNER JOIN ${project ? 'projects' : 'blog_posts'} p ON p.id = tu.content_id
            WHERE tu.content_type = ? AND p.is_published = 1
            GROUP BY tu.tag_id
        ) u ON u.tag_id = t.id
        ${type ? 'WHERE t.type = ?' : ''}
        ORDER BY u.usage_count DESC, t.name ASC LIMIT ?
    `, params);
    return rows.map(row => ({ ...row, usage_count: Number(row.usage_count) }));
};

const getPopular = async (limit = 10, { type = null, publicOnly = false } = {}) => {
    if (publicOnly) return getPublicPopular(limit, type);
    let query = `SELECT * FROM tags WHERE usage_count > 0`;
    const params = [];
    if (type) {
        query += ` AND type = ?`;
        params.push(type);
    }
    query += ` ORDER BY usage_count DESC, name ASC LIMIT ?`;
    params.push(limit);
    return await executeQuery(query, params);
};

const getTopSkills = async (limit = 10, type = 'general') => {
    const query = `
        SELECT * FROM tags
        WHERE type = ? AND usage_count > 0
        ORDER BY usage_count DESC, name ASC
        LIMIT ?
    `;
    return await executeQuery(query, [type, limit]);
};

const getById = async (id, querySingle = executeQuerySingle) => (
    await querySingle('SELECT * FROM tags WHERE id = ?', [id])
);

const getBySlug = async (slug) => (
    await executeQuerySingle('SELECT * FROM tags WHERE slug = ?', [slug])
);

const getByName = async (name) => (
    await executeQuerySingle('SELECT * FROM tags WHERE name = ?', [name])
);

const search = async (searchTerm, limit = 10, { type = null }: { type?: string | null } = {}) => {
    let query = `
        SELECT * FROM tags
        WHERE (name LIKE ? OR description LIKE ?)
    `;
    const params: any[] = [`%${searchTerm}%`, `%${searchTerm}%`];
    if (type) {
        query += ` AND type = ?`;
        params.push(type);
    }
    query += ` ORDER BY usage_count DESC, name ASC LIMIT ?`;
    params.push(limit);
    return await executeQuery(query, params);
};

module.exports = {
    getAll,
    getById,
    getByName,
    getBySlug,
    getPopular,
    getTopSkills,
    search
};
export {};
