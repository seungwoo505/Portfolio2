import { validDisplayOption } from './display-options';
import { validCopyField } from './page-copy';
const { parseIntegerEnv } = require('./env-number');

export const isContactEmail = (email: string): boolean => /^(?=.{1,64}@)[a-z0-9!#$%&'*+\/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+\/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(email);

export const mib = 1024 * 1024;
export const uploadCeiling = parseIntegerEnv(process.env.UPLOAD_MAX_FILE_SIZE, { fallback: 50 * mib, min: mib, max: 50 * mib });
export const defaultUploadBytes = parseIntegerEnv(process.env.UPLOAD_MAX_FILE_SIZE, { fallback: 20 * mib, min: mib, max: 50 * mib });
export const keywordCeiling = Math.min(20, parseIntegerEnv(process.env.AI_MAX_KEYWORDS, { fallback: 20, clamp: false }));
export const imageFormats = ['jpeg', 'png', 'gif', 'webp'];

export const mailDefaults = {
    enabled: false,
    visitorEnabled: true,
    ownerEnabled: true,
    sender: '',
    owner: '',
    senderName: 'noonday',
    noSubject: '(제목 없음)',
    visitorSubject: '[noonday] 문의가 접수되었습니다',
    visitorBody: [
        '{{name}} 님, 문의해 주셔서 감사합니다.',
        '보내주신 내용은 아래와 같습니다.',
        '',
        '{{subject}}',
        '{{message}}',
        '',
        '덧붙이실 내용이 있으면 이 메일에 답장해 주세요.',
        '',
        '※ 직접 남긴 문의가 아니라면 답장하거나 본문의 링크를 열지 마세요.'
    ].join('\n'),
    ownerSubject: '[문의] {{subject}} · 포트폴리오',
    ownerBody: '{{name}} <{{email}}>\n\n{{message}}'
};

const defaultPrompts = {
    summaryPrompt: '핵심을 자연스럽고 간결한 한국어로 요약하세요. 정확한 기술명 표식을 유지하세요.',
    keywordPrompt: [
        '검색에 효과적인 키워드를 추출하세요.',
        '- 핵심 주제와 직접 연관된 구체적인 명사와 기술명을 선택하세요.',
        '- 기술명은 표식 또는 원래 표기를 유지하고, 한국어는 자연스러운 검색어 형태를 사용하세요.',
        '- 구체적인 복합 키워드도 사용할 수 있습니다.',
        '- 조사, 접속사, 부사와 일반적이거나 의미 없는 단어는 선택하지 마세요.'
    ].join('\n')
};

export const aiDefaults = {
    ...defaultPrompts,
    summaryLength: 160,
    keywordCount: Math.min(10, keywordCeiling),
    model: '',
    techTerms: [
        'React', 'Next.js', 'JavaScript', 'TypeScript', 'Node.js', 'CSS', 'HTML', '.NET',
        'React.js', 'Vue.js', 'Angular', 'Svelte', 'Express.js', 'HTML5', 'CSS3', 'Tailwind CSS', 'Bootstrap',
        'MongoDB', 'PostgreSQL', 'MySQL', 'Redis', 'AWS', 'Vercel', 'Netlify', 'GitHub', 'Docker', 'Next', 'Node'
    ],
    priorityKeywords: [
        '개발', '구현', '사용', '적용', '설계', '최적화', '향상',
        '문제', '해결', '분석', '설정', '배포', '테스트'
    ],
    fallbackKeywords: ['기술', '개발']
};

export const editorDefaults = {
    providerConfigured: Boolean(process.env.OPENAI_API_KEY?.trim()),
    mail_settings: mailDefaults,
    ai_settings: aiDefaults,
    keywordCeiling,
    uploadCeiling: Math.floor(uploadCeiling / mib),
    upload_max_mib: Math.floor(defaultUploadBytes / mib)
};

export type MailSettings = typeof mailDefaults;
export type AiSettings = typeof aiDefaults;
export const privateEditorKeys = new Set(['mail_settings', 'ai_settings', 'upload_max_mib']);

const record = (value: unknown): value is Record<string, unknown> =>
    Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, size: number): value is string =>
    typeof value === 'string' && value.trim().length > 0 && value.length <= size && !/[\x00-\x1f\x7f]/.test(value);
const integer = (value: unknown, max: number, min = 1) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const list = (value: unknown, max: number, size: number) =>
    Array.isArray(value) && value.length <= max && new Set(value).size === value.length &&
    value.every(item => text(item, size) && item === item.trim());

export function validMail(value: unknown): value is MailSettings {
    if (!record(value) || Object.keys(value).some(key => !Object.hasOwn(mailDefaults, key)) ||
        typeof value.enabled !== 'boolean' || typeof value.visitorEnabled !== 'boolean' ||
        typeof value.ownerEnabled !== 'boolean' || !text(value.senderName, 80) ||
        !text(value.noSubject, 100) || /[{}]/.test(value.noSubject)) return false;
    for (const address of [value.owner, value.sender]) {
        if (!value.enabled && address === '') continue;
        if (!text(address, 254) || !isContactEmail(address)) return false;
    }
    for (const key of ['visitorSubject', 'ownerSubject', 'visitorBody', 'ownerBody']) {
        const template = value[key];
        if (typeof template !== 'string' || !template.trim() || template.length > 10000 || template.includes('\0')) return false;
        if (key.endsWith('Subject') && (!text(template, 255) || template.includes('{{message}}'))) return false;
        if (/[{}]/.test(template.replace(/\{\{(name|email|subject|message|id)\}\}/g, ''))) return false;
    }
    return true;
}

export function mailSettings(value: unknown) {
    const config = record(value) ? { ...mailDefaults, ...value } : mailDefaults;
    return validMail(config) && config.enabled && (config.visitorEnabled || config.ownerEnabled) ? config : null;
}

function validPrompt(value: unknown): value is string {
    return typeof value === 'string' && Boolean(value.trim()) && value.length <= 2000 &&
        !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value);
}

export function readAiSettings(input: unknown): AiSettings | null {
    if (!record(input)) return null;
    const value = { ...defaultPrompts, ...input };
    return validAi(value) ? value : null;
}

function validAi(value: unknown): value is AiSettings {
    return record(value) && Object.keys(value).every(key => Object.hasOwn(aiDefaults, key))
        && validPrompt(value.summaryPrompt) && validPrompt(value.keywordPrompt)
        && integer(value.summaryLength, 500, 30) && integer(value.keywordCount, keywordCeiling)
        && typeof value.model === 'string' && (value.model === '' || /^[a-zA-Z0-9][\w.:-]{0,99}$/.test(value.model))
        && list(value.techTerms, 200, 80) && list(value.priorityKeywords, 100, 40) && list(value.fallbackKeywords, 20, 20);
}

export async function readUploadPolicy(settings) {
    const [size, formats] = await Promise.all([settings.getValue('upload_max_mib'), settings.getValue('allowed_file_types')]);
    return {
        maxBytes: integer(size, 50) ? Math.min(uploadCeiling, size * mib) : defaultUploadBytes,
        formats: formats == null ? imageFormats : imageFormats.filter(format => Array.isArray(formats) && formats.includes(format))
    };
}

function link(value: unknown, maxLength = 2048) {
    if (!text(value, maxLength) || /[\\\s]/.test(value) || !/^(?:\/(?!\/)|https:\/\/)/i.test(value)) return false;
    try {
        const url = new URL(value, 'https://example.org');
        return url.protocol === 'https:' && !url.username && !url.password;
    } catch {
        return false;
    }
}

function validRows(value: unknown, aliases: boolean) {
    if (!Array.isArray(value) || value.length > (aliases ? 100 : 20)) return false;
    if (value.some(row => !record(row) || Object.keys(row).length !== 2 || (aliases
        ? !text(row.from, 100) || !text(row.to, 100)
        : !text(row.label, 50) || !link(row.href)))) return false;
    const keys = new Set(value.map(row => aliases ? row.from.trim().toLowerCase() : row.href));
    return keys.size === value.length && (!aliases || value.every(row => !keys.has(row.to.trim().toLowerCase())));
}

export function validCanonicalPair(scope: unknown, url: unknown) {
    return scope !== 'site' || !url || (typeof url === 'string' && /^https:\/\/[^/\\?#\s]+\/?$/i.test(url) && link(url));
}

const sections = ['hero', 'projects', 'contributions', 'skills', 'blog', 'contact'];
export const editorTypes = {
    display_options: 'json', page_content: 'json', home_layout: 'json', header_links: 'json', footer_links: 'json', technology_aliases: 'json',
    home_technology_limit: 'number', blog_tag_limit: 'number',
    home_post_limit: 'number', home_project_limit: 'number', rss_item_limit: 'number', blog_featured_limit: 'number',
    hero_image_light: 'string', hero_image_dark: 'string', canonical_scope: 'string', canonical_url: 'string',
    mail_settings: 'json', ai_settings: 'json', upload_max_mib: 'number'
};

export function validateEditorSetting(key: string, value: unknown, isPublic?: boolean) {
    if (!Object.hasOwn(editorTypes, key.toLowerCase())) return null;
    if (!Object.hasOwn(editorTypes, key)) return { error: '설정 키의 대소문자를 확인해 주세요.' };
    const hidden = privateEditorKeys.has(key);
    if (hidden && isPublic) return { error: '운영 설정은 공개할 수 없습니다.' };
    const config = { value, type: editorTypes[key], is_public: hidden ? false : isPublic ?? true };
    switch (key) {
        case 'mail_settings':
            if (record(value)) config.value = { visitorEnabled: true, ownerEnabled: true, ...value };
            if (!validMail(config.value)) return { error: '메일 주소, 제목, 본문과 치환 항목을 확인해 주세요.' };
            break;
        case 'ai_settings':
            config.value = readAiSettings(value);
            if (!config.value) return { error: 'AI 지침, 요약 길이, 키워드 수, 모델명과 기술 용어 목록을 확인해 주세요.' };
            break;
        case 'upload_max_mib':
            if (!integer(value, editorDefaults.uploadCeiling)) return { error: '이미지 크기를 1~' + editorDefaults.uploadCeiling + 'MiB 사이의 정수로 입력해 주세요.' };
            break;
        case 'home_layout':
            if (!Array.isArray(value) || value.length !== sections.length || !value.every(item => record(item) &&
                Object.keys(item).length === 2 && typeof item.visible === 'boolean') ||
                !sections.every(id => value.some(item => item.id === id)) || !value.some(item => item.visible)) {
                return { error: '홈 섹션은 각각 한 번씩 포함하고 한 개 이상 표시해 주세요.' };
            }
            break;
        case 'display_options':
            if (!record(value) || !Object.entries(value).every(([field, item]) => validDisplayOption(field, item))) {
                return { error: '목록과 본문 표시 기준, 읽기 속도, 댓글 개수 및 공유 이미지 설정을 확인해 주세요.' };
            }
            return { config: { ...config, is_public: true } };
        case 'page_content':
            if (!record(value) || !Object.entries(value).every(([field, entry]) =>
                typeof entry === 'string' && validCopyField(field, entry) && entry.length <= 2000 &&
                !/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(entry) && (!field.endsWith('Url') || entry === '' || link(entry)))) {
                return { error: '페이지 문구와 연결 주소를 확인해 주세요.' };
            }
            break;
        case 'header_links':
        case 'footer_links':
        case 'technology_aliases':
            if (!validRows(value, key === 'technology_aliases')) return { error: '목록의 빈 값, 중복, 순환 별칭 또는 잘못된 주소를 확인해 주세요.' };
            break;
        case 'hero_image_light':
        case 'hero_image_dark':
            if (value !== '' && !link(value, 4096)) {
                return { error: '홈 이미지 주소를 확인해 주세요.' };
            }
            break;
        case 'canonical_url':
            if (value !== '' && !link(value)) return { error: '정규 URL은 사이트 내 경로나 HTTPS 주소를 사용해 주세요.' };
            return { config: { ...config, is_public: isPublic } };
        case 'canonical_scope':
            if (value !== 'home' && value !== 'site') return { error: '정규 URL 적용 범위를 선택해 주세요.' };
            break;
        default:
            if (!integer(value, 50, ['blog_featured_limit', 'home_technology_limit', 'blog_tag_limit'].includes(key) ? 0 : 1)) return { error: '표시할 개수를 확인해 주세요.' };
    }
    return { config };
}
