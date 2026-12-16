import { isCalendarDate, normalizeDisplayOrder, validateTextFields } from '../../../utils/write-validation';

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

const experienceTypes = new Set(['work', 'education', 'volunteer', 'certification']);

const storedDate = (value) => value instanceof Date
    ? value.toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
    : value?.slice(0, 10);

interface PreviousExperience {
    type?: string;
    start_date?: Date | string | null;
    end_date?: Date | string | null;
    is_current?: boolean | number | null;
}

const validateExperiencePayload = (body, previous?: PreviousExperience) => {
    if (!hasRequiredStringFields(body, ['type', 'title'])) {
        return '타입과 제목은 필수입니다.';
    }
    if (!experienceTypes.has(body.type) && !(body.type === 'project' && previous?.type === 'project')) {
        return '직장, 교육, 봉사활동, 자격증 중에서 경험 유형을 선택해 주세요.';
    }
    for (const key of ['start_date', 'end_date']) {
        const value = body[key];
        if (value != null && value !== '' && !isCalendarDate(value)) {
            return '경력 날짜를 YYYY-MM-DD 형식으로 입력해 주세요.';
        }
    }
    if (body.is_current != null && ![true, false, 0, 1].includes(body.is_current)) {
        return '진행 여부를 확인해 주세요.';
    }
    if (hasOwn(body, 'start_date') || hasOwn(body, 'end_date') || hasOwn(body, 'is_current')) {
        const start = hasOwn(body, 'start_date') ? body.start_date : storedDate(previous?.start_date);
        const end = hasOwn(body, 'end_date') ? body.end_date : storedDate(previous?.end_date);
        const current = hasOwn(body, 'is_current') ? body.is_current : previous?.is_current;
        if (current && end) return '진행 중인 경험은 종료일을 비워 주세요.';
        if (start && end && start > end) return '종료일은 시작일보다 빠를 수 없습니다.';
    }
    if (hasOwn(body, 'achievements')
        && (!Array.isArray(body.achievements) || !body.achievements.every((item) => typeof item === 'string'))) {
        return '성과는 문자열 배열이어야 합니다.';
    }
    return validateTextFields(body, {
        title: 200, company: 200, company_or_institution: 200, location: 100, description: 'text'
    }) || normalizeDisplayOrder(body);
};

module.exports = {
    experienceStringFields,
    getExperiencePayload,
    mapExperienceBody,
    validateExperiencePayload
};
export {};
