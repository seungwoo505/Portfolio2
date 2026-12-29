import { matchContentColumns } from '../../utils/sql-search';

const {
    toBooleanOrNull,
    toChoice,
    toStringArray,
    toStringValue
} = require('./common');

// content_text가 없는 예전 글에서만 웹의 문단 구분과 인라인 태그 처리 방식을 적용한다.
const legacyBody = "COALESCE(NULLIF(bp.content_html, ''), bp.content)";
const visibleBody = `REGEXP_REPLACE(${legacyBody},
    '(?is)<!--.*?-->|<script([[:space:]][^>]*)?>.*?</script>|<style([[:space:]][^>]*)?>.*?</style>', '')`;
const paragraphs = `REGEXP_REPLACE(${visibleBody}, '</?(br|p|div|li|h[1-6]|tr|td)([[:space:]/][^>]*)?>', ' ')`;
const plainBody = `REGEXP_REPLACE(${paragraphs}, '</?[a-z][^>]*>', '')`;
const decodedBody = Object.entries({ nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "''", amp: '&' })
    .reduce((sql, [name, value]) => `REPLACE(${sql}, '&${name};', '${value}')`, plainBody);
const searchBody = `COALESCE(NULLIF(TRIM(bp.content_text), ''),
    REGEXP_REPLACE(${decodedBody}, '[[:space:]]+', ' '))`;

const normalizeBlogFilters = (filters: Record<string, any> = {}) => {
    const {
        limit = 10,
        offset = 0,
        search = '',
        tags = [],
        featured = null,
        status = 'published',
        sort = 'published_at',
        order = 'desc',
        published_only = true
    } = filters;

    return {
        limit,
        offset,
        publishedOnly: published_only,
        projection: filters.projection,
        cardFilters: filters.cardFilters || [],
        search: toStringValue(search).trim(),
        tags: toStringArray(tags),
        featured: toBooleanOrNull(featured),
        status: toChoice(status, ['published', 'draft', 'all'], 'published'),
        sort: toChoice(sort, ['published_at', 'created_at', 'title', 'view_count', 'reading_time'], 'published_at'),
        order: toChoice(order, ['asc', 'desc'], 'desc')
    };
};

const appendBlogFilterConditions = (normalizedFilters) => {
    const whereConditions = [];
    const queryParams = [];

    if (normalizedFilters.status === 'published') {
        whereConditions.push('bp.is_published = TRUE');
    } else if (normalizedFilters.status === 'draft') {
        whereConditions.push('bp.is_published = FALSE');
    } else if (normalizedFilters.publishedOnly) {
        whereConditions.push('bp.is_published = TRUE');
    }

    if (normalizedFilters.featured !== null) {
        const { featured } = normalizedFilters;
        whereConditions.push(featured ? 'bp.is_featured = ?' : '(bp.is_featured = ? OR bp.is_featured IS NULL)');
        queryParams.push(featured ? 1 : 0);
    }

    for (const tags of [normalizedFilters.tags, normalizedFilters.cardFilters]) {
        if (!tags.length) continue;
        const tagPlaceholders = tags.map(() => '?').join(',');
        whereConditions.push(`
            bp.id IN (
                SELECT tu.content_id
                FROM tag_usage tu
                INNER JOIN tags t ON tu.tag_id = t.id
                WHERE tu.content_type = 'blog_post'
                AND ${tags === normalizedFilters.cardFilters ? 'BINARY ' : ''}t.slug IN (${tagPlaceholders})
            )
        `);
        queryParams.push(...tags);
    }

    if (normalizedFilters.search) {
        const { condition, params } = matchContentColumns([
            'bp.title', 'bp.excerpt', 'bp.meta_description', 'bp.meta_keywords',
            searchBody
        ], normalizedFilters.search);
        whereConditions.push(condition);
        queryParams.push(...params);
    }

    return {
        queryParams,
        whereClause: whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : ''
    };
};

const buildBlogOrderClause = ({ sort, order, projection }) => {
    if (projection === 'home') return 'ORDER BY bp.is_featured DESC, bp.home_order ASC, bp.published_at DESC, bp.id DESC';
    if (projection === 'cards' || projection === 'body') {
        const direction = order.toUpperCase();
        if (sort === 'published_at') return `ORDER BY bp.public_sort_time ${direction}, bp.is_featured DESC, bp.id DESC`;
        const primary = sort === 'title' ? '' : `COALESCE(bp.${sort}, 0) ${direction}, `;
        return `ORDER BY ${primary}bp.is_featured DESC, bp.public_sort_time DESC, bp.id DESC`;
    }
    return `ORDER BY bp.is_featured DESC, bp.${sort} ${order.toUpperCase()}, bp.id DESC`;
};

module.exports = {
    appendBlogFilterConditions,
    buildBlogOrderClause,
    normalizeBlogFilters
};
export {};
