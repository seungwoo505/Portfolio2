const {
    getPlainBody,
    hasRequiredStringFields,
    trimStringFields
} = require('../../../utils/request-body');

const experienceStringFields = ['type', 'title', 'company', 'company_or_institution'];

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

const mapExperienceBody = (body) => {
    const mappedData = { ...body };

    if (hasOwn(body, 'company')) {
        mappedData.company_or_institution = body.company;
    } else if (hasOwn(body, 'company_or_institution')) {
        mappedData.company_or_institution = body.company_or_institution;
    }

    return mappedData;
};

const getExperiencePayload = (req) => (
    trimStringFields(getPlainBody(req), experienceStringFields)
);

const validateExperiencePayload = (body) => {
    if (!hasRequiredStringFields(body, ['type', 'title'])) {
        return '타입과 제목은 필수입니다.';
    }
    if (hasOwn(body, 'achievements')
        && (!Array.isArray(body.achievements) || !body.achievements.every((item) => typeof item === 'string'))) {
        return '성과는 문자열 배열이어야 합니다.';
    }
    return null;
};

module.exports = {
    experienceStringFields,
    getExperiencePayload,
    mapExperienceBody,
    validateExperiencePayload
};
export {};
