const SHOWCASE_KEY = 'contribution_showcase';
const MAX_FEATURED = 20;
const DEFAULT_FEATURED = 3;

export type ContributionShowcase = { limit?: number; featured_ids: number[]; pulls_url: string; project_name: string };

function validPullsUrl(value: string) {
    if (value.length > 512 || !/^https:\/\/github\.com\//i.test(value) || /[\\\r\n\t]/.test(value)) return false;
    try {
        const url = new URL(value);
        if (!/^\/[a-z0-9-]+\/[\w.-]+\/pulls\/?$/i.test(url.pathname) || url.hash || url.searchParams.size !== 1) return false;
        const terms = url.searchParams.get('q')?.trim().split(/\s+/) ?? [];
        return terms.length === 2 && terms.includes('is:pr') && terms.some(term => /^author:[a-z0-9][a-z0-9-]*$/i.test(term));
    } catch {
        return false;
    }
}

function readShowcase(input: unknown): { data?: ContributionShowcase; error?: string } {
    if (!input || typeof input !== 'object' || Array.isArray(input)
        || Object.keys(input).some(key => !['featured_ids', 'pulls_url', 'project_name', 'limit'].includes(key))) {
        return { error: '홈 표시 설정을 확인해 주세요.' };
    }
    const { featured_ids, pulls_url, project_name, limit = DEFAULT_FEATURED } = input as Partial<ContributionShowcase>;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_FEATURED) {
        return { error: '대표 PR 개수는 1~20개로 설정해 주세요.' };
    }
    if (!Array.isArray(featured_ids) || featured_ids.length > limit
        || !featured_ids.every(id => Number.isSafeInteger(id) && id > 0 && id <= 0xffffffff)
        || new Set(featured_ids).size !== featured_ids.length) {
        return { error: '서로 다른 대표 PR을 최대 ' + limit + '개까지 선택해 주세요.' };
    }
    if (typeof pulls_url !== 'string' || (pulls_url.trim() && !validPullsUrl(pulls_url.trim()))) {
        return { error: 'GitHub에서 작성자로 검색한 전체 PR 주소를 입력해 주세요.' };
    }
    if (typeof project_name !== 'string' || project_name.trim().length > 40) {
        return { error: '프로젝트 표시명은 40자 이내로 입력해 주세요.' };
    }
    return { data: { ...(Object.hasOwn(input, 'limit') ? { limit } : {}), featured_ids, pulls_url: pulls_url.trim(), project_name: pulls_url.trim() ? project_name.trim() : '' } };
}

module.exports = { SHOWCASE_KEY, DEFAULT_FEATURED, MAX_FEATURED, readShowcase };
