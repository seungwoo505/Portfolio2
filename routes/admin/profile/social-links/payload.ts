import { normalizeDisplayOrder, normalizeFlags, validateTextFields } from '../../../../utils/write-validation';

const {
    getPlainBody,
    hasInvalidProvidedStringFields,
    hasRequiredStringFields,
    trimStringFields
} = require('../../../../utils/request-body');

const socialLinkStringFields = ['platform', 'url'];

const validateSocialFields = (body) => (
    validateTextFields(body, { platform: 50, url: 255, icon: 100 })
    || normalizeDisplayOrder(body)
    || normalizeFlags(body, ['is_active'])
);

const getSocialLinkPayload = (req) => (
    trimStringFields(getPlainBody(req), socialLinkStringFields)
);

const validateCreateSocialLinkPayload = (body) => {
    if (!hasRequiredStringFields(body, socialLinkStringFields)) {
        return '플랫폼과 URL은 필수입니다.';
    }

    return validateSocialFields(body);
};

const validateUpdateSocialLinkPayload = (body) => {
    if (Object.keys(body).length === 0) {
        return '수정할 소셜 링크 정보가 필요합니다.';
    }

    if (hasInvalidProvidedStringFields(body, socialLinkStringFields)) {
        return '플랫폼과 URL은 비어 있을 수 없습니다.';
    }

    return validateSocialFields(body);
};

module.exports = {
    getSocialLinkPayload,
    validateCreateSocialLinkPayload,
    validateUpdateSocialLinkPayload
};
export {};
