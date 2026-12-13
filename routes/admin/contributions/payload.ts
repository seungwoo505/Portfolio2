const { getPlainBody, trimStringFields } = require('../../../utils/request-body');

const textFields = {
    repository: { label: '저장소', limit: 255 },
    title: { label: '제목', limit: 255 },
    description: { label: '설명', limit: 4000 },
    pr_url: { label: 'PR 주소', limit: 512 },
    status: { label: '상태', limit: 6 }
};
const fields = Object.keys(textFields);

function validPrUrl(value: string) {
    if (!/^https:\/\//i.test(value) || /[\s\\]/u.test(value)) return false;
    try {
        const url = new URL(value);
        return Boolean(url.hostname) && !url.username && !url.password;
    } catch {
        return false;
    }
}

function readPayload(req, partial = false) {
    const data = trimStringFields(getPlainBody(req), fields);
    const keys = Object.keys(data);
    if (!keys.length || keys.some(key => !Object.hasOwn(textFields, key))) {
        return { error: '저장할 기여 항목을 확인해 주세요.' };
    }
    for (const field of partial ? keys : fields) {
        const value = data[field];
        const { label, limit } = textFields[field];
        if (typeof value !== 'string' || !value || value.length > limit) {
            return { error: `${label} 항목은 1~${limit}자 사이의 문자열이어야 합니다.` };
        }
    }
    if ('pr_url' in data && !validPrUrl(data.pr_url)) {
        return { error: 'PR 주소는 인증 정보가 없는 HTTPS 주소여야 합니다.' };
    }
    if ('status' in data && !['open', 'merged', 'closed'].includes(data.status)) {
        return { error: 'PR 상태는 open, merged, closed 중 하나여야 합니다.' };
    }
    return { data };
}

module.exports = { readPayload };
export {};
