import { imageInputLimit } from '../../../utils/upload/content';
import type { Request } from 'express';
import { normalizeDisplayOrder, normalizeFlags, validateTextFields } from '../../../utils/write-validation';
const { getTagNamesError } = require('../../../utils/tag-names');

const {
    getPlainBody,
    hasInvalidProvidedStringFields,
    trimStringFields
} = require('./common');

type BlogPayload = Record<string, unknown>;

type BlogUpdatePayloadResult = {
    error: string;
} | {
    body: BlogPayload;
};

const hasUsableContent = (body: BlogPayload): boolean => (
    (typeof body.content === 'string' && body.content.trim().length > 0)
    || (typeof body.content_text === 'string' && body.content_text.trim().length > 0)
);

const normalizeBlogContentFields = (body: BlogPayload): BlogPayload => {
    const normalizedBody = trimStringFields(body, ['title', 'content', 'content_text']);

    if (
        (typeof normalizedBody.content !== 'string' || normalizedBody.content.trim().length === 0)
        && typeof normalizedBody.content_text === 'string'
        && normalizedBody.content_text.trim().length > 0
    ) {
        normalizedBody.content = normalizedBody.content_text;
    }

    return normalizedBody;
};

const validateBlogFields = (body: BlogPayload) => (
    (Object.hasOwn(body, 'heading_mode') && !['auto', 'hide', 'keep'].includes(body.heading_mode as string)
        ? '첫 제목 처리 방식을 확인해 주세요.' : null)
    || normalizeDisplayOrder(body, 'home_order')
    || getTagNamesError(body.tags)
    || validateTextFields(body, {
        title: 300, meta_title: 300, featured_image: imageInputLimit(body.featured_image, 500), content: 'longtext', content_text: 'longtext',
        content_html: 'longtext', excerpt: 'text', meta_description: 'text', meta_keywords: 'text'
    })
    || normalizeFlags(body, ['is_published', 'is_featured'])
);

const normalizeBlogUpdatePayload = (req: Request): BlogUpdatePayloadResult => {
    const body = normalizeBlogContentFields(getPlainBody(req));
    const error = validateBlogFields(body);
    if (error) return { error };

    if (Object.keys(body).length === 0) {
        return {
            error: '수정할 블로그 포스트 정보가 필요합니다.'
        };
    }

    if (hasInvalidProvidedStringFields(body, ['title'])) {
        return {
            error: '제목과 내용은 비어 있을 수 없습니다.'
        };
    }

    if (Object.prototype.hasOwnProperty.call(body, 'content') && !hasUsableContent(body)) {
        return {
            error: '제목과 내용은 비어 있을 수 없습니다.'
        };
    }

    return { body };
};

module.exports = {
    hasUsableContent,
    validateBlogFields,
    normalizeBlogContentFields,
    normalizeBlogUpdatePayload
};
