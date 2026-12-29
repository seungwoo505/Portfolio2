import { parseFlag, validateTextFields } from '../../../utils/write-validation';

const { toStringValue } = require('../../../utils/filter-values');

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

const parseNumber = (value, { integer = false, min = 0, max = null } = {}) => {
    if (value === null) {
        return null;
    }
    if (value === undefined) {
        return undefined;
    }

    let parsed;
    if (typeof value === 'number') {
        parsed = value;
    } else if (typeof value === 'string') {
        const normalizedValue = value.trim();
        if (normalizedValue === '') {
            return null;
        }
        const numberPattern = integer
            ? /^-?\d+$/
            : /^-?(?:\d+|\d+\.\d+|\.\d+)$/;
        if (!numberPattern.test(normalizedValue)) {
            return undefined;
        }
        parsed = Number(normalizedValue);
    } else {
        return undefined;
    }

    if (
        !Number.isFinite(parsed)
        || (integer && !Number.isInteger(parsed))
        || parsed < min
        || (max !== null && parsed > max)
    ) {
        return undefined;
    }

    return parsed;
};

const setStringField = (payload, body, field, { nullable = true } = {}) => {
    if (!hasOwn(body, field)) {
        return null;
    }

    const value = body[field] === null ? null : toStringValue(body[field]).trim();
    if (value === '' && nullable) {
        payload[field] = null;
        return null;
    }
    if (value === '' || (value === null && !nullable)) {
        return `${field} 값이 필요합니다.`;
    }

    payload[field] = value;
    return null;
};

const normalizeSkillPayload = (body: Record<string, any> = {}, { requireRequired = false } = {}) => {
    if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        return { error: '기술 스택 입력값은 객체여야 합니다.' };
    }
    const payload: Record<string, any> = {};

    if (requireRequired && !hasOwn(body, 'name')) {
        return { error: '기술명을 입력해주세요.' };
    }
    if (requireRequired || hasOwn(body, 'name')) {
        const nameError = setStringField(payload, body, 'name', { nullable: false });
        if (nameError) {
            return { error: '기술명을 입력해주세요.' };
        }
    }

    if (requireRequired || hasOwn(body, 'category_id')) {
        const categoryId = parseNumber(body.category_id, { integer: true, min: 1 });
        if (categoryId === undefined || categoryId === null) {
            return { error: '유효한 카테고리를 선택해주세요.' };
        }
        payload.category_id = categoryId;
    }

    if (hasOwn(body, 'proficiency_level')) {
        const proficiencyLevel = parseNumber(body.proficiency_level, { integer: true, min: 0, max: 100 });
        if (proficiencyLevel === undefined || proficiencyLevel === null) {
            return { error: '숙련도는 0부터 100 사이의 숫자여야 합니다.' };
        }
        payload.proficiency_level = proficiencyLevel;
    } else if (requireRequired) {
        payload.proficiency_level = 50;
    }

    if (hasOwn(body, 'years_of_experience')) {
        const yearsOfExperience = parseNumber(body.years_of_experience, { min: 0, max: 99.9 });
        if (yearsOfExperience === undefined || (yearsOfExperience !== null && !Number.isInteger(yearsOfExperience * 10))) {
            return { error: '경력 연수는 0부터 99.9 사이의 숫자로 소수 첫째 자리까지 입력해 주세요.' };
        }
        payload.years_of_experience = yearsOfExperience;
    } else if (requireRequired) {
        payload.years_of_experience = null;
    }

    if (body.usage_example != null && typeof body.usage_example !== 'string') {
        return { error: '활용 사례를 문자열로 입력해 주세요.' };
    }
    for (const field of ['icon', 'color', 'usage_example']) {
        const error = setStringField(payload, body, field);
        if (error) {
            return { error };
        }
        if (requireRequired && field !== 'usage_example' && !hasOwn(payload, field)) {
            payload[field] = null;
        }
    }

    if (hasOwn(body, 'display_order')) {
        const displayOrder = parseNumber(body.display_order, { integer: true, min: 0, max: 2147483647 });
        if (displayOrder === undefined || displayOrder === null) {
            return { error: '표시 순서는 0 이상의 숫자여야 합니다.' };
        }
        payload.display_order = displayOrder;
    } else if (requireRequired) {
        payload.display_order = 0;
    }

    if (hasOwn(body, 'is_featured')) {
        const isFeatured = parseFlag(body.is_featured);
        if (isFeatured === null) {
            return { error: '추천 상태는 boolean 값이어야 합니다.' };
        }
        payload.is_featured = isFeatured;
    } else if (requireRequired) {
        payload.is_featured = false;
    }

    const error = validateTextFields(payload, { name: 100, icon: 100, color: 7, usage_example: 1000 });
    return error ? { error } : { data: payload };
};

module.exports = {
    hasOwn,
    normalizeSkillPayload,
    parseNumber,
    setStringField,
    toStringValue
};
export {};
