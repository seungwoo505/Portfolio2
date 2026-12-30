import { readPage } from '../card-page';

const {
    executeQuery,
    executeQuerySingle,
    mapProjectListItems
} = require('./common');
const {
    appendProjectFilterConditions,
    buildProjectOrderClause,
    normalizeProjectFilters,
    searchContent
} = require('./filters');

const summaryColumns = `
    p.id, p.title, p.slug, p.description, p.short_description, p.excerpt, p.meta_title, p.meta_description,
    p.thumbnail_image, p.featured_image, p.demo_url, p.github_url, p.technologies, p.start_date,
    p.end_date, p.is_ongoing, p.status, p.is_featured, p.is_published, p.display_order,
    p.view_count, p.meta_keywords, p.created_at, p.updated_at`;
const needsPreview = "NULLIF(TRIM(p.excerpt), '') IS NULL AND NULLIF(TRIM(p.description), '') IS NULL";
const previewColumns = `
    CASE WHEN ${needsPreview} THEN p.content_text END AS content_text,
    CASE WHEN ${needsPreview} AND NULLIF(TRIM(p.content_text), '') IS NULL
        THEN COALESCE(NULLIF(p.content_html, ''), NULLIF(p.content, ''), p.detailed_description) END AS content`;
const listColumns = `${summaryColumns}, ${previewColumns}`;
const searchColumns = `${summaryColumns}, ${searchContent} AS content, p.content_text, p.detailed_description`;

module.exports = {
    async getCardFacets() {
        const rows = await executeQuery(`
            SELECT DISTINCT p.technologies COLLATE utf8mb4_bin AS csv, NULL AS name
            FROM projects p WHERE p.is_published = 1 AND p.technologies IS NOT NULL
            UNION ALL
            SELECT DISTINCT NULL, s.name COLLATE utf8mb4_bin
            FROM project_skills ps JOIN skills s ON s.id = ps.skill_id
            JOIN projects p ON p.id = ps.project_id AND p.is_published = 1
            UNION ALL
            SELECT DISTINCT NULL, t.name COLLATE utf8mb4_bin
            FROM tag_usage tu JOIN tags t ON t.id = tu.tag_id
            JOIN projects p ON p.id = tu.content_id AND p.is_published = 1
            WHERE tu.content_type = 'project'
        `);
        const names = rows.flatMap(row => row.csv ? row.csv.split(',') : [row.name]);
        return { technologies: [...new Set(names.map(name => name?.trim()).filter(Boolean))] };
    },

    /**
     * @description 모든 프로젝트를 조회하고 연관된 스킬/태그/이미지 정보를 병합한다.
     * @param {?number} [limit=null] 조회할 최대 개수
     * @param {number} [offset=0] 조회 시작 오프셋
     * @returns {Promise<Array>} 프로젝트 목록
     */
    async getAll(limit = null, offset = 0) {
        const queryParams = [];
        let query = `
            SELECT p.*
            FROM projects p
            ORDER BY p.is_featured DESC, p.display_order ASC, p.created_at DESC, p.id DESC
        `;

        if (limit) {
            query += ` LIMIT ? OFFSET ?`;
            queryParams.push(limit, offset);
        }

        const projects = await executeQuery(query, queryParams);
        return await mapProjectListItems(projects);
    },

    /**
     * @description 다양한 조건을 조합하여 프로젝트를 검색한다.
     * @param {Object} filters 필터 옵션
     * @returns {Promise<Array>} 필터링된 프로젝트 목록
     */
    async getWithFilters(filters: Record<string, unknown> = {}) {
        const normalizedFilters = normalizeProjectFilters(filters);
        const { queryParams, whereClause } = appendProjectFilterConditions(normalizedFilters);
        const orderClause = buildProjectOrderClause(normalizedFilters);
        const { projection } = filters;
        let columns = filters.view === 'list' ? listColumns : filters.view === 'search' ? searchColumns : 'p.*';
        if (projection === 'cards') columns = listColumns;
        if (projection === 'home') columns = `p.id, p.title, p.slug, p.description, p.excerpt, p.meta_description, p.thumbnail_image,
            p.featured_image, p.is_featured, p.is_published, p.view_count, ${previewColumns}`;
        if (projection === 'body') columns = `p.id, p.is_published, ${searchContent} AS content, p.content_text, p.detailed_description`;
        const projects = await readPage(executeQuery, columns, `FROM projects p ${whereClause}`,
            queryParams, orderClause, normalizedFilters, 'p');
        if (projection === 'body') return projects;
        return mapProjectListItems(projects, columns === 'p.*');
    },

    /**
     * @description 필터 조건에 맞는 프로젝트 총 개수를 반환한다.
     * @param {Object} filters 필터 옵션
     * @returns {Promise<number>} 프로젝트 총 개수
     */
    async getCountWithFilters(filters = {}) {
        const normalizedFilters = normalizeProjectFilters(filters);
        const { queryParams, whereClause } = appendProjectFilterConditions(normalizedFilters);

        const query = `
            SELECT COUNT(*) as total
            FROM projects p
            ${whereClause}
        `;

        const result = await executeQuerySingle(query, queryParams);
        return result.total || 0;
    },

    /**
     * @description 추천 프로젝트 목록을 조회한다.
     * @param {number} [limit=5] 최대 조회 개수
     * @param {number} [offset=0] 시작 오프셋
     * @returns {Promise<Array>} 추천 프로젝트 목록
     */
    async getFeatured(limit = 5, offset = 0) {
        const query = `
            SELECT p.*
            FROM projects p
            WHERE p.is_featured = 1 AND p.is_published = 1
            ORDER BY p.display_order ASC, p.created_at DESC, p.id DESC
            LIMIT ? OFFSET ?
        `;

        const projects = await executeQuery(query, [limit, offset]);
        return await mapProjectListItems(projects);
    }
};
export {};
