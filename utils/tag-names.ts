const getTagNamesError = (value: unknown): string | null => {
    if (value == null) return null;
    const names = typeof value === 'string' ? value.split(',') : value;
    if (!Array.isArray(names) || !names.every(name => typeof name === 'string')) {
        return '태그는 쉼표로 구분한 문자열 또는 문자열 배열이어야 합니다.';
    }
    return names.some(name => [...name.trim()].length > 100) ? '태그 이름은 100자 이내로 입력해 주세요.' : null;
};

const normalizeTagNames = (value: unknown): string[] => {
    const error = getTagNamesError(value);
    if (error) throw Object.assign(new TypeError(error), { code: 'INVALID_TAG_NAMES' });
    if (Array.isArray(value)) return value;
    return typeof value === 'string' ? value.split(',') : [];
};

module.exports = { getTagNamesError, normalizeTagNames };
export {};
