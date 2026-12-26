import type { ParsedQs } from 'qs';

const { parsePagination } = require('../../../utils/pagination');
const { toOptionalBoolean, toCsvStringArray, toStringArray, toStringValue } = require('../../../utils/filter-values');

function projectionOptions(query: ParsedQs) {
    const { projection, filter } = query;
    if (projection === 'body' || projection === 'home') return { projection };
    if (projection !== 'cards') return {};
    if (filter === undefined) return { projection };
    try {
        const values = typeof filter === 'string' ? JSON.parse(filter) : null;
        if (Array.isArray(values) && values.every(value => typeof value === 'string' && value.trim())) {
            return { projection, cardFilters: [...new Set<string>(values)] };
        }
    } catch { /* 잘못된 JSON은 빈 필터와 구분한다. */ }
    return { error: 'filter는 이름으로 구성된 JSON 배열이어야 합니다.' };
}

function listOrder(query: ParsedQs, fallback: string) {
    if (query.projection === 'cards' || query.projection === 'body') {
        const sort = toStringValue(query.sort).trim().toLowerCase();
        fallback = sort === 'title' || sort === 'display_order' ? 'asc' : 'desc';
    }
    return toStringValue(query.order, fallback);
}

const buildProjectFilters = (query: ParsedQs) => {
    const featured = toOptionalBoolean(query.featured);
    if (!featured.isValid) {
        return {
            error: 'featured 값은 boolean이어야 합니다.'
        };
    }

    const { limit, page, offset } = parsePagination(query, {
        defaultLimit: 10,
        maxLimit: 50
    });

    // 명시 배열과 반복 키는 각 기술명을 보존하고 단일 문자열은 기존 CSV 계약을 유지한다.
    const skills = query['skills[]'] !== undefined
        ? toStringArray(query['skills[]'])
        : Array.isArray(query.skills)
            ? toStringArray(query.skills)
            : toCsvStringArray(query.skills);

    return {
        limit,
        page,
        offset,
        ...projectionOptions(query),
        search: toStringValue(query.search),
        tags: toCsvStringArray(query.tags),
        ...(query.view === 'list' || query.view === 'search' ? { view: query.view } : {}),
        skills,
        featured: featured.value,
        status: 'published',
        sort: toStringValue(query.sort, query.projection === 'cards' ? 'created_at' : 'display_order'),
        order: listOrder(query, 'asc'),
        published_only: true
    };
};

const buildPostFilters = (query: ParsedQs) => {
    const featured = toOptionalBoolean(query.featured);
    if (!featured.isValid) {
        return {
            error: 'featured 값은 boolean이어야 합니다.'
        };
    }

    const { limit, page, offset } = parsePagination(query, {
        defaultLimit: 10,
        maxLimit: 50
    });

    return {
        limit,
        page,
        offset,
        ...projectionOptions(query),
        search: toStringValue(query.search),
        tags: toCsvStringArray(query.tags),
        ...(query.view === 'list' && { view: query.view }),
        featured: featured.value,
        status: 'published',
        sort: toStringValue(query.sort, 'published_at'),
        order: listOrder(query, 'desc'),
        published_only: true
    };
};

module.exports = {
    buildPostFilters,
    buildProjectFilters,
    parsePagination,
    toOptionalBoolean,
    toStringValue
};
