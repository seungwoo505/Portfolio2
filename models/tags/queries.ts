const { executeQuery, executeQuerySingle } = require('../db-utils');

type PublicSections = { blog: boolean; projects: boolean };
type TagFilter = { type?: string | null; publicSections?: PublicSections };

const getAll = async ({ type = null, publicSections }: TagFilter = {}) => {
    if (publicSections) return getPublicTags(publicSections, type);
    let query = `SELECT * FROM tags`;
    const params = [];
    if (type) {
        query += ` WHERE type = ?`;
        params.push(type);
    }
    query += ` ORDER BY usage_count DESC, name ASC`;
    return await executeQuery(query, params);
};

async function getPublicTags(sections: PublicSections, type: string | null, limit?: number) {
    const sources = [];
    if (sections.blog) sources.push(`SELECT tu.tag_id FROM tag_usage tu
        JOIN blog_posts b ON b.id = tu.content_id WHERE tu.content_type = 'blog_post' AND b.is_published = 1`);
    if (sections.projects) sources.push(`SELECT tu.tag_id FROM tag_usage tu
        JOIN projects p ON p.id = tu.content_id WHERE tu.content_type = 'project' AND p.is_published = 1`);
    if (!sources.length) return [];
    const params: (string | number)[] = [];
    if (type) params.push(type);
    if (limit !== undefined) params.push(limit);
    const rows = await executeQuery(`
        SELECT t.id, t.name, t.slug, t.description, t.color, t.type, t.created_at, t.updated_at, u.usage_count
        FROM tags t
        INNER JOIN (
            SELECT tag_id, COUNT(*) AS usage_count FROM (${sources.join(' UNION ALL ')}) visible_usage
            GROUP BY tag_id
        ) u ON u.tag_id = t.id
        ${type ? 'WHERE t.type = ?' : ''}
        ORDER BY u.usage_count DESC, t.name ASC ${limit !== undefined ? 'LIMIT ?' : ''}
    `, params);
    return rows.map(row => ({ ...row, usage_count: Number(row.usage_count) }));
}

const getPopular = async (limit = 10, { type = null, publicOnly = false, publicSections }: TagFilter & { publicOnly?: boolean } = {}) => {
    if (publicOnly) return getPublicTags({
        blog: type !== 'project' && publicSections?.blog !== false,
        projects: type === 'project' && publicSections?.projects !== false
    }, type, limit);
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
