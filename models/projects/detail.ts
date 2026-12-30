import { mediaPrefixes } from '../../utils/upload/content';

const {
    defaultQueryContext,
    executeQuery,
    executeQuerySingle
} = require('./common');

const getProjectRelations = async (id, query = executeQuery, compact = false) => {
    return await Promise.all([
        query(`
            SELECT s.* FROM skills s
            INNER JOIN project_skills ps ON s.id = ps.skill_id
            WHERE ps.project_id = ?
            ORDER BY s.name ASC
        `, [id]),
        compact ? [] : query(`
            SELECT * FROM project_images
            WHERE project_id = ?
            ORDER BY display_order ASC, id ASC
        `, [id]),
        query(`
            SELECT t.* FROM tags t
            INNER JOIN tag_usage tu ON t.id = tu.tag_id
            WHERE tu.content_type = 'project' AND tu.content_id = ?
            ORDER BY t.name ASC
        `, [id])
    ]);
};

module.exports = {
    /**
     * @description ID 기반으로 프로젝트 상세 정보를 조회한다.
     * @param {number} id 프로젝트 ID
     * @returns {Promise<Object|null>} 프로젝트 정보 또는 null
     */
    async getById(id, db = defaultQueryContext) {
        const project = await db.querySingle(`
            SELECT * FROM projects WHERE id = ?
        `, [id]);

        if (!project) return null;

        const [skills, images, tags] = await getProjectRelations(id, db.query);

        return {
            ...project,
            featured: Boolean(project.is_featured),
            skills,
            images,
            tags
        };
    },

    /**
     * @description 슬러그 기반으로 프로젝트 상세 정보를 조회한다.
     * @param {string} slug 프로젝트 슬러그
     * @returns {Promise<Object|null>} 프로젝트 정보 또는 null
     */
    async getBySlug(slug, compact = false) {
        const columns = compact ? `id, title, slug, description, short_description, detailed_description,
            content, content_html, content_text, thumbnail_image, featured_image, demo_url, github_url,
            technologies, start_date, end_date, is_ongoing, is_operating, period_label, status, is_featured, is_published, display_order,
            view_count, meta_title, meta_keywords, created_at, updated_at, excerpt, meta_description,
            (SELECT size_bytes FROM media_files
             WHERE filename = CONVERT(SUBSTRING_INDEX(projects.featured_image, '/', -1) USING ascii)
             AND projects.featured_image IN (${mediaPrefixes.map(() => 'CONCAT(?, filename)').join(', ')})) AS featured_image_bytes,
            EXISTS (SELECT 1 FROM project_images WHERE project_id = projects.id) AS has_gallery` : '*';
        const project = await executeQuerySingle(`
            SELECT ${columns} FROM projects WHERE slug = ?${compact ? ' AND is_published = 1' : ''}
        `, compact ? [...mediaPrefixes, slug] : [slug]);

        if (!project) return null;

        const [skills, images, tags] = await getProjectRelations(project.id, executeQuery, compact && !Number(project.has_gallery));
        delete project.has_gallery;

        return {
            ...project,
            featured: Boolean(project.is_featured),
            long_description: project.content_text || project.content || project.detailed_description,
            skills,
            images,
            tags
        };
    },

    async getLegacyCover(file: string) {
        const urls = mediaPrefixes.flatMap(prefix => [prefix + file, prefix + file.replace('.gif', '-p.gif')]);
        return executeQuerySingle(
            `SELECT featured_image FROM projects WHERE legacy_cover_file = ? AND is_published = 1
                AND featured_image IN (${urls.map(() => '?').join(', ')}) LIMIT 1`,
            [file, ...urls]
        );
    },

    async getPublishedCover(slug: string) {
        return executeQuerySingle(
            'SELECT slug, is_published, featured_image FROM projects WHERE slug = ? AND is_published = 1',
            [slug]
        );
    },

    async getPublishedViewTarget(slug: string) {
        return await executeQuerySingle(
            'SELECT id, slug, COALESCE(view_count, 0) AS view_count FROM projects WHERE slug = ? AND is_published = TRUE',
            [slug]
        );
    },

    /**
     * @description 수정 시각을 유지하면서 프로젝트 조회수를 1 증가시킨다.
     * @param {number} id 프로젝트 ID
     * @returns {Promise<boolean>} 조회수 반영 여부
     */
    async incrementView(id) {
        const result = await executeQuery(
            'UPDATE projects SET view_count = COALESCE(view_count, 0) + 1, updated_at = updated_at WHERE id = ? AND is_published = TRUE',
            [id]
        );
        return result.affectedRows === 1;
    }
};
export {};
