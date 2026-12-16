import { validateTextFields } from '../../../utils/write-validation';

const {
    getPlainBody,
    hasInvalidProvidedStringFields,
    hasRequiredStringFields,
    trimStringFields
} = require('../../../utils/request-body');

const tagStringFields = ['name', 'slug', 'description', 'color', 'type'];

const getTagPayload = (req) => trimStringFields(getPlainBody(req), tagStringFields);

const validateTagFields = (body) => {
    if (Object.hasOwn(body, 'type') && !['blog', 'project', 'general'].includes(body.type)) {
        return '태그 유형은 블로그, 프로젝트, 공통 중 하나를 선택해 주세요.';
    }
    return validateTextFields(body, { name: 100, slug: 120, color: 7, description: 'text' });
};

const validateCreateTagPayload = (body) => {
    if (!hasRequiredStringFields(body, ['name'])) {
        return '태그 이름은 필수입니다.';
    }
    return validateTagFields(body);
};

const validateUpdateTagPayload = (body) => {
    if (Object.keys(body).length === 0) {
        return '수정할 태그 정보가 필요합니다.';
    }

    if (hasInvalidProvidedStringFields(body, ['name'])) {
        return '태그 이름은 비어 있을 수 없습니다.';
    }

    return validateTagFields(body);
};

module.exports = {
    getTagPayload,
    tagStringFields,
    validateCreateTagPayload,
    validateUpdateTagPayload
};
export {};
