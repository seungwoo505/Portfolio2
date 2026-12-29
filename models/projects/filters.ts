import { matchContentColumns } from '../../utils/sql-search';

const {
    toBooleanOrNull,
    toChoice,
    toStringArray,
    toStringValue
} = require('./common');

// HTML만 남은 구형 프로젝트도 검색 결과와 검색용 목록에 같은 본문을 제공한다.
const searchContent = `CASE WHEN NULLIF(p.content, '') IS NULL AND NULLIF(TRIM(p.content_text), '') IS NULL
    THEN COALESCE(NULLIF(p.content_html, ''), p.content) ELSE p.content END`;

const normalizeProjectFilters = (filters: Record<string, any> = {}) => {
    const {
        limit = 10,
        offset = 0,
        search = '',
        tags = [],
        skills = [],
        featured = null,
        status = 'published',
        sort = 'created_at',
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
        skills: toStringArray(skills),
        featured: toBooleanOrNull(featured),
        status: toChoice(status, ['published', 'draft', 'all'], 'published'),
        sort: toChoice(sort, ['created_at', 'title', 'view_count', 'display_order'], 'created_at'),
        order: toChoice(order, ['asc', 'desc'], 'desc')
    };
};

const appendProjectFilterConditions = (normalizedFilters) => {
    const whereConditions = [];
    const queryParams = [];

    if (normalizedFilters.status === 'published') {
        whereConditions.push('p.is_published = 1');
    } else if (normalizedFilters.status === 'draft') {
        whereConditions.push('p.is_published = 0');
    } else if (normalizedFilters.publishedOnly) {
        whereConditions.push('p.is_published = 1');
    }

    if (normalizedFilters.featured !== null) {
        const { featured } = normalizedFilters;
        whereConditions.push(featured ? 'p.is_featured = ?' : '(p.is_featured = ? OR p.is_featured IS NULL)');
        queryParams.push(featured ? 1 : 0);
    }

    if (normalizedFilters.tags.length > 0) {
        const tagPlaceholders = normalizedFilters.tags.map(() => '?').join(',');
        whereConditions.push(`
            p.id IN (
                SELECT tu.content_id
                FROM tag_usage tu
                INNER JOIN tags t ON tu.tag_id = t.id
                WHERE tu.content_type = 'project'
                AND t.slug IN (${tagPlaceholders})
            )
        `);
        queryParams.push(...normalizedFilters.tags);
    }

    if (normalizedFilters.skills.length > 0) {
        const skillPlaceholders = normalizedFilters.skills.map(() => '?').join(',');
        whereConditions.push(`
            p.id IN (
                SELECT ps.project_id
                FROM project_skills ps
                INNER JOIN skills s ON ps.skill_id = s.id
                WHERE s.name IN (${skillPlaceholders})
            )
        `);
        queryParams.push(...normalizedFilters.skills);
    }

    const names = normalizedFilters.cardFilters;
    if (names.length) {
        const slots = names.map(() => '?').join(',');
        const tokens = names.filter(name => !name.includes(','));
        const csv = "TRIM(REGEXP_REPLACE(COALESCE(p.technologies, ''), '[[:space:]]*,[[:space:]]*', ','))";
        const matches = tokens.map(() => 'FIND_IN_SET(BINARY ?, BINARY ' + csv + ') > 0');
        whereConditions.push('(' + [
            ...matches,
            `p.id IN (SELECT ps.project_id FROM project_skills ps JOIN skills s ON s.id = ps.skill_id
                WHERE BINARY TRIM(s.name) IN (${slots}))`,
            `p.id IN (SELECT tu.content_id FROM tag_usage tu JOIN tags t ON t.id = tu.tag_id
                WHERE tu.content_type = 'project' AND BINARY TRIM(t.name) IN (${slots}))`
        ].join(' OR ') + ')');
        queryParams.push(...tokens, ...names, ...names);
    }

    if (normalizedFilters.search) {
        const { condition, params } = matchContentColumns([
            'p.title', 'p.description', 'p.excerpt', 'p.short_description',
            'p.detailed_description', searchContent, 'p.content_text', 'p.technologies'
        ], normalizedFilters.search);
        const skill = matchContentColumns(['s.name'], normalizedFilters.search);
        const tag = matchContentColumns(['t.name'], normalizedFilters.search);
        whereConditions.push(`(${condition}
            OR EXISTS (SELECT 1 FROM project_skills ps JOIN skills s ON s.id = ps.skill_id
                WHERE ps.project_id = p.id AND ${skill.condition})
            OR EXISTS (SELECT 1 FROM tag_usage tu JOIN tags t ON t.id = tu.tag_id
                WHERE tu.content_type = 'project' AND tu.content_id = p.id AND ${tag.condition})
        )`);
        queryParams.push(...params, ...skill.params, ...tag.params);
    }

    return {
        queryParams,
        whereClause: whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : ''
    };
};

const buildProjectOrderClause = ({ sort, order, projection }) => {
    if (projection === 'cards' || projection === 'body') {
        const direction = order.toUpperCase();
        if (sort === 'created_at') return `ORDER BY p.created_at ${direction}, p.is_featured DESC, p.id DESC`;
        const primary = sort === 'display_order' ? 'COALESCE(p.display_order, 0) ASC, '
            : sort === 'view_count' ? `COALESCE(p.view_count, 0) ${direction}, ` : '';
        return `ORDER BY ${primary}p.is_featured DESC, p.created_at DESC, p.id DESC`;
    }
    if (projection === 'home' || sort === 'display_order') {
        return 'ORDER BY p.is_featured DESC, p.display_order ASC, p.created_at DESC, p.id DESC';
    }

    return `ORDER BY p.is_featured DESC, p.${sort} ${order.toUpperCase()}, p.id DESC`;
};

module.exports = {
    appendProjectFilterConditions,
    buildProjectOrderClause,
    normalizeProjectFilters,
    searchContent
};
export {};
