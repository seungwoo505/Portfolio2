import { imageInputLimit } from '../../../utils/upload/content';
import { isCalendarDate, normalizeDisplayOrder, normalizeFlags, validateTextFields } from '../../../utils/write-validation';
const { getTagNamesError } = require('../../../utils/tag-names');

type ProjectPayload = Record<string, unknown>;

const validateProjectFields = (body: ProjectPayload): string | null => {
    if (body.status === 'planning') body.status = 'planned';
    if (Object.hasOwn(body, 'status') && !['planned', 'in_progress', 'completed'].includes(body.status as string)) {
        return '프로젝트 상태는 예정, 진행 중, 완료 중 하나를 선택해 주세요.';
    }
    for (const field of ['start_date', 'end_date']) {
        if (body[field] === '') body[field] = null;
        if (body[field] != null && !isCalendarDate(body[field])) {
            return '프로젝트 날짜를 YYYY-MM-DD 형식으로 입력해 주세요.';
        }
    }
    if (body.start_date && body.end_date && body.start_date > body.end_date) {
        return '종료일은 시작일보다 빠를 수 없습니다.';
    }
    if (body.legacy_cover_file === '') body.legacy_cover_file = null;
    if (body.legacy_cover_file != null && (typeof body.legacy_cover_file !== 'string' || !/^[a-f0-9]{64}\.gif$/.test(body.legacy_cover_file))) {
        return '이전 GIF 파일명은 소문자 16진수 64자리와 .gif로 입력해 주세요.';
    }
    if (body.images !== undefined) {
        if (!Array.isArray(body.images) || body.images.length > 30 || body.images.some(image =>
            !image || typeof image.image_url !== 'string' || !image.image_url.trim() ||
            image.image_url.length > 4096 || (image.alt_text != null &&
                (typeof image.alt_text !== 'string' || image.alt_text.length > 255)))) {
            return '갤러리 이미지 주소와 설명을 확인해 주세요. 최대 30장까지 저장할 수 있습니다.';
        }
    }
    const flagError = normalizeFlags(body, ['is_published', 'is_featured', 'is_ongoing', 'is_operating']);
    if (flagError) return flagError;
    if (body.status !== undefined && body.is_ongoing !== undefined && body.is_ongoing !== (body.status === 'in_progress')) {
        return '진행 중 여부와 프로젝트 상태가 일치하지 않습니다.';
    }
    return getTagNamesError(body.tags)
        || validateTextFields(body, {
            title: 200, meta_title: 300, period_label: 80, thumbnail_image: imageInputLimit(body.thumbnail_image, 255),
            featured_image: imageInputLimit(body.featured_image, 3000), demo_url: 500, project_url: 500, github_url: 500,
            description: 'text', excerpt: 'text', meta_description: 'text', meta_keywords: 'text',
            detailed_description: 'longtext', content: 'longtext', content_html: 'longtext', content_text: 'longtext'
        })
        || normalizeDisplayOrder(body);
};

const normalizeUndefinedFields = (body: ProjectPayload): ProjectPayload => {
    const normalizedData: ProjectPayload = {};

    Object.keys(body).forEach((key) => {
        normalizedData[key] = body[key] === undefined ? null : body[key];
    });

    return normalizedData;
};

const normalizeProjectContentFields = (body: ProjectPayload, { partial = false } = {}): ProjectPayload => {
    const normalizedData = normalizeUndefinedFields(body);
    const description = typeof normalizedData.description === 'string'
        ? normalizedData.description.trim()
        : '';

    if (!description && (!partial || Object.prototype.hasOwnProperty.call(normalizedData, 'description'))) {
        const fallback = [
            normalizedData.excerpt,
            normalizedData.meta_description,
            normalizedData.content_text,
            normalizedData.content
        ].find((value): value is string => typeof value === 'string' && value.trim().length > 0);

        if (fallback) {
            normalizedData.description = fallback.trim().slice(0, 500);
        }
    }

    return normalizedData;
};

module.exports = {
    validateProjectFields,
    normalizeProjectContentFields,
    normalizeUndefinedFields
};

export {};
