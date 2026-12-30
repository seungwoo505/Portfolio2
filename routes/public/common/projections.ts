import { displayNumber } from '../../../utils/display-options';
const { buildPaginationMeta } = require('../../../utils/pagination');

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function bodyText(row) {
    if (row.content_text?.trim()) return row.content_text.trim();
    return (row.content_html || row.content || '')
        .replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
        .replace(/<\/?(?:br|p|div|li|h[1-6]|tr|td)\b[^>]*>/gi, ' ')
        .replace(/<\/?[a-z][^>]*>/gi, '')
        .replace(/&(amp|lt|gt|quot|apos|nbsp|#\d+|#x[\da-f]+);/gi, (entity, key) => {
            if (key[0] !== '#') return entities[key.toLowerCase()] || entity;
            const code = Number(key.slice(1).replace(/^x/i, '0x'));
            return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
        })
        .replace(/\s+/g, ' ').trim();
}

export function preview(text: string, length: number) {
    return text.slice(0, length).replace(/[\uD800-\uDBFF]$/, '');
}

export async function summaryLimit(key: 'homeLength' | 'blogLength' | 'projectLength') {
    const settings = await require('../../../models/site-settings').getValue('display_options');
    return displayNumber(settings, key);
}

export function postProjection(item, projection: string, length = projection === 'home' ? 140 : 180) {
    const { id, is_published, title, slug, excerpt, created_at, published_at, view_count, is_featured } = item;
    const text = bodyText(item);
    if (projection === 'body') return { id, is_published, content_text: text };
    if (projection === 'home') {
        return { id, is_published, title, slug, excerpt: excerpt?.trim() ? excerpt : preview(text, length), created_at, published_at, view_count };
    }
    const { reading_time, meta_description, meta_keywords, tag_details } = item;
    return {
        id, is_published, title, slug, excerpt, created_at, published_at, view_count, is_featured,
        reading_time, meta_description, meta_keywords, tag_details,
        content_text: preview(text, length),
        // SQL에서 미리 읽은 다음 문자가 공백이어도 그 뒤에 본문이 남아 있을 수 있다.
        deferredBody: text.length > length || (item.content_text?.length ?? 0) > length
    };
}

export function needsProjectSummary(item) {
    return !item.excerpt?.trim() && !item.description?.trim() && Boolean(
        item.content_text || item.content_html || item.content || item.detailed_description || item.long_description || item.meta_description
    );
}

export function automaticProjectSummary(item, length: number) {
    if (!needsProjectSummary(item)) return;
    const { content_text, content_html, content, detailed_description, long_description } = item;
    const text = bodyText({ content_text, content_html, content: content || detailed_description || long_description });
    return preview(text || item.meta_description?.trim() || '', length);
}

export function projectProjection(item, projection: string, length = 160) {
    const { id, is_published, content, content_text, detailed_description } = item;
    if (projection === 'body') return { id, is_published, content, content_text, detailed_description };
    const { title, slug, excerpt, description, thumbnail_image, featured_image, is_featured, tags, skills, view_count } = item;
    const summary = automaticProjectSummary(item, length) ?? excerpt;
    return { id, is_published, title, slug, excerpt: summary, description, thumbnail_image, featured_image, is_featured, tags, skills, view_count };
}

export async function publicPage(model, filters) {
    const [items, count] = await Promise.all([
        model.getWithFilters(filters), model.getCountWithFilters(filters)
    ]);
    const pagination = buildPaginationMeta(filters, count);
    if (filters.projection !== 'cards') return { items, meta: { pagination } };

    const complete = pagination.page === 1 && pagination.total === items.length &&
        !filters.search && !filters.cardFilters?.length && !filters.tags.length &&
        !filters.skills?.length && filters.featured == null;
    if (complete) return { items, meta: { pagination, facets: { complete: true } } };

    const page = Math.min(pagination.page, Math.max(1, pagination.totalPages));
    const [rows, facets] = await Promise.all([
        page === pagination.page || !pagination.total ? items : model.getWithFilters({
            ...filters, page, offset: (page - 1) * pagination.limit
        }),
        model.getCardFacets(),
    ]);
    return { items: rows, meta: { pagination: { ...pagination, page }, facets } };
}
