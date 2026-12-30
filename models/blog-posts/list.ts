import { readPage } from '../card-page';

const {
    CacheUtils,
    executeQuery,
    executeQuerySingle,
    mapBlogPostListItems
} = require('./common');
const {
    appendBlogFilterConditions,
    buildBlogOrderClause,
    normalizeBlogFilters
} = require('./filters');

const legacyColumns = `CASE WHEN NULLIF(TRIM(bp.content_text), '') IS NULL THEN bp.content_html END AS content_html,
    CASE WHEN NULLIF(TRIM(bp.content_text), '') IS NULL AND NULLIF(bp.content_html, '') IS NULL
        THEN bp.content END AS content`;

const baseColumns = 'bp.id, bp.title, bp.slug, bp.excerpt, bp.is_published, bp.is_featured, bp.view_count, bp.published_at, bp.created_at';
const cardColumns = (limit: number) => `${baseColumns}, bp.reading_time, bp.meta_description, bp.meta_keywords,
    LEFT(TRIM(bp.content_text), ${limit + 1}) AS content_text, ${legacyColumns}`;
const listColumns = `${baseColumns}, bp.uuid, bp.featured_image, bp.reading_time, bp.meta_title,
    bp.meta_description, bp.meta_keywords, bp.updated_at, bp.content_text, ${legacyColumns}`;

module.exports = {
    async getCardFacets() {
        const tags = await executeQuery(`
            SELECT t.id, t.slug, t.name, COUNT(DISTINCT tu.content_id) AS post_count
            FROM tag_usage tu
            JOIN tags t ON t.id = tu.tag_id
            JOIN blog_posts bp ON bp.id = tu.content_id AND bp.is_published = TRUE
            WHERE tu.content_type = 'blog_post'
            GROUP BY t.id, t.slug, t.name
        `);
        return { tags: tags.map(tag => ({ ...tag, post_count: Number(tag.post_count) })) };
    },

    /**
     * @description 블로그 글 목록을 캐시를 활용해 조회한다.
     * @param {number} [limit=10] 최대 조회 개수
     * @param {number} [offset=0] 시작 오프셋
     * @param {boolean} [published_only=true] 게시된 글만 가져올지 여부
     * @returns {Promise<Array>} 블로그 글 목록
     */
    async getAll(limit = 10, offset = 0, published_only = true) {
        const cacheKey = CacheUtils.generateKey('blog_posts', 'all', limit, offset, published_only);

        return await CacheUtils.cacheApiResponse(cacheKey, async () => {
            const whereClause = published_only ? 'WHERE bp.is_published = TRUE' : '';

            const query = `
                SELECT bp.*
                FROM blog_posts bp
                ${whereClause}
                ORDER BY bp.is_featured DESC, bp.published_at DESC, bp.created_at DESC, bp.id DESC
                LIMIT ? OFFSET ?
            `;

            const posts = await executeQuery(query, [limit, offset]);
            return await mapBlogPostListItems(posts);
        }, 300);
    },

    /**
     * @description 검색어, 태그, 정렬 조건 등을 이용해 블로그 글을 조회한다.
     * @param {Object} filters 필터 옵션
     * @returns {Promise<Array>} 필터링된 블로그 글 목록
     */
    async getWithFilters(filters: Record<string, unknown> = {}) {
        const normalizedFilters = normalizeBlogFilters(filters);
        const { queryParams, whereClause } = appendBlogFilterConditions(normalizedFilters);
        const orderClause = buildBlogOrderClause(normalizedFilters);

        const { projection } = filters;
        let columns = filters.view === 'list' ? listColumns : 'bp.*';
        const previewLength = typeof filters.previewLength === 'number' && Number.isInteger(filters.previewLength)
            && filters.previewLength >= 30 && filters.previewLength <= 500 ? filters.previewLength : undefined;
        if (projection === 'cards') columns = cardColumns(previewLength ?? 180);
        if (projection === 'home') columns = `${baseColumns}, LEFT(TRIM(bp.content_text), ${(previewLength ?? 140) + 1}) AS content_text, ${legacyColumns}`;
        if (projection === 'body') columns = `bp.id, bp.is_published, bp.content_text, ${legacyColumns}`;
        const posts = await readPage(executeQuery, columns, `FROM blog_posts bp ${whereClause}`,
            queryParams, orderClause, normalizedFilters, 'bp');
        if (projection === 'home' || projection === 'body') return posts;
        return mapBlogPostListItems(posts, projection === 'cards' || filters.view === 'list');
    },

    /**
     * @description 필터 조건에 맞는 블로그 글 개수를 반환한다.
     * @param {Object} filters 필터 옵션
     * @returns {Promise<number>} 조건에 해당하는 글 수
     */
    async getCountWithFilters(filters = {}) {
        const normalizedFilters = normalizeBlogFilters(filters);
        const { queryParams, whereClause } = appendBlogFilterConditions(normalizedFilters);

        const query = `
            SELECT COUNT(*) as total
            FROM blog_posts bp
            ${whereClause}
        `;

        const result = await executeQuerySingle(query, queryParams);
        return result.total || 0;
    },

    /**
     * @description 추천 블로그 글을 조회한다.
     * @param {number} [limit=5] 최대 조회 개수
     * @param {number} [offset=0] 시작 오프셋
     * @returns {Promise<Array>} 추천 블로그 글 목록
     */
    async getFeatured(limit = 5, offset = 0) {
        const cacheKey = CacheUtils.generateKey('blog_posts', 'featured', limit, offset);

        return await CacheUtils.cacheApiResponse(cacheKey, async () => {
            const posts = await executeQuery(`
                SELECT bp.*
                FROM blog_posts bp
                WHERE bp.is_published = TRUE AND bp.is_featured = TRUE
                ORDER BY bp.published_at DESC, bp.id DESC
                LIMIT ? OFFSET ?
            `, [limit, offset]);

            return await mapBlogPostListItems(posts);
        }, 300);
    }
};
export {};
