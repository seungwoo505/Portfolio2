import { normalizeDisplayOrder, validateTextFields } from '../../../utils/write-validation';

const {
    getPlainBody,
    hasInvalidProvidedStringFields,
    hasRequiredStringFields,
    trimStringFields
} = require('../../../utils/request-body');

const interestStringFields = ['title', 'description', 'icon', 'category'];

const getInterestPayload = (req) => trimStringFields(getPlainBody(req), interestStringFields);

const validateInterestFields = (body) => {
    if (Object.hasOwn(body, 'category') && !['technical', 'personal'].includes(body.category)) {
        return '관심사 분류는 기술 또는 개인 중 하나를 선택해 주세요.';
    }
    return validateTextFields(body, { title: 200, icon: 100, description: 'text' }) || normalizeDisplayOrder(body);
};

const validateCreateInterestPayload = (body) => {
    if (!hasRequiredStringFields(body, ['title', 'category'])) {
        return '제목과 카테고리는 필수입니다.';
    }
    return validateInterestFields(body);
};

const validateUpdateInterestPayload = (body) => {
    if (Object.keys(body).length === 0) {
        return '수정할 관심사 정보가 필요합니다.';
    }

    if (hasInvalidProvidedStringFields(body, ['title', 'category'])) {
        return '제목과 카테고리는 비어 있을 수 없습니다.';
    }

    return validateInterestFields(body);
};

module.exports = {
    getInterestPayload,
    interestStringFields,
    validateCreateInterestPayload,
    validateUpdateInterestPayload
};
export {};
