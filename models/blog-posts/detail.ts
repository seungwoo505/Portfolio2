const {
    CacheUtils,
    defaultQueryContext,
    executeQuery,
    executeQuerySingle
} = require('./common');

const mapPostDetail = async (post, query = executeQuery) => {
    const tags = await query(`
        SELECT t.* FROM tags t
        INNER JOIN tag_usage tu ON t.id = tu.tag_id
        WHERE tu.content_type = 'blog_post' AND tu.content_id = ?
    `, [post.id]);
    return {
        ...post,
        featured: Boolean(post.is_featured),
        tags
    };
};

module.exports = {
    /**
     * @description 슬러그를 이용해 단일 블로그 글을 조회한다.
     * @param {string} slug 블로그 글 슬러그
     * @returns {Promise<Object|null>} 블로그 글 데이터 또는 null
     */
    async getBySlug(slug, compact = false) {
        const columns = compact ? `id, title, slug, excerpt, content, content_html, content_text,
            featured_image, home_order, heading_mode, is_featured, is_published, view_count, reading_time, meta_title,
            meta_description, meta_keywords, created_at, updated_at, published_at` : '*';
        const post = await executeQuerySingle(`
            SELECT ${columns} FROM blog_posts WHERE slug = ? AND is_published = TRUE
        `, [slug]);

        if (!post) return null;
        return await mapPostDetail(post);
    },

    /**
     * @description 관리자용으로 슬러그 기반 블로그 글을 조회한다.
     * @param {string} slug 블로그 글 슬러그
     * @returns {Promise<Object|null>} 블로그 글 데이터 또는 null
     */
    async getBySlugAdmin(slug) {
        const cacheKey = CacheUtils.generateKey('blog_post_admin', 'slug', slug);

        return await CacheUtils.cacheApiResponse(cacheKey, async () => {
            const post = await executeQuerySingle(`
                SELECT * FROM blog_posts WHERE slug = ?
            `, [slug]);

            if (!post) return null;

            return await mapPostDetail(post);
        }, 600);
    },

    /**
     * @description ID로 블로그 글을 조회한다.
     * @param {number} id 블로그 글 ID
     * @returns {Promise<Object|null>} 블로그 글 데이터 또는 null
     */
    async getById(id, db = defaultQueryContext) {
        const post = await db.querySingle('SELECT * FROM blog_posts WHERE id = ?', [id]);

        if (!post) return null;

        return await mapPostDetail(post, db.query);
    },

    /**
     * @description UUID로 블로그 글을 조회한다.
     * @param {string} uuid 블로그 글 UUID
     * @returns {Promise<Object|null>} 블로그 글 데이터 또는 null
     */
    async getByUuid(uuid) {
        return await executeQuerySingle('SELECT * FROM blog_posts WHERE uuid = ?', [uuid]);
    },

    async getPublishedViewTarget(slug: string) {
        return await executeQuerySingle(
            'SELECT id, slug, COALESCE(view_count, 0) AS view_count FROM blog_posts WHERE slug = ? AND is_published = TRUE',
            [slug]
        );
    },

    /**
     * @description 수정 시각을 유지하면서 블로그 글 조회수를 1 증가시킨다.
     * @param {number} id 블로그 글 ID
     * @returns {Promise<boolean>} 조회수 반영 여부
     */
    async incrementView(id) {
        const result = await executeQuery(
            'UPDATE blog_posts SET view_count = COALESCE(view_count, 0) + 1, updated_at = updated_at WHERE id = ? AND is_published = TRUE',
            [id]
        );
        return result.affectedRows === 1;
    }
};
export {};
