import { editorTypes, privateEditorKeys, validateEditorSetting, imageFormats } from './editor-settings';

const features = {
    enable_comments: 'boolean', enable_rss: 'boolean', maintenance_mode: 'boolean',
    primary_color: 'string', secondary_color: 'string', font_family: 'string', dark_mode: 'string',
    contact_phone: 'string', contact_address: 'string',
    max_login_attempts: 'number', session_timeout: 'number', allowed_file_types: 'json'
} as const;

const privateFeatures = new Set(['max_login_attempts', 'session_timeout', 'allowed_file_types', 'maintenance_mode']);
const imageTypes = imageFormats;
const prefix = 'feature.';
const alwaysPublic = new Set([
    'enable_blog', 'enable_projects', 'enable_search', 'show_animations', 'robots_index', 'robots_follow', 'enable_contact_form'
]);
const publicKeys = new Set([
    ...alwaysPublic, ...Object.keys(editorTypes),
    'site_title', 'site_description', 'site_logo', 'favicon', 'personal_bio', 'meta_keywords', 'meta_author',
    'seo_title', 'seo_description', 'og_title', 'og_description', 'og_image', 'og_alt', 'twitter_title',
    'twitter_description', 'twitter_username', 'google_verification', 'contact_description', 'contact_email',
    'business_hours', 'contact_form_name_placeholder', 'contact_form_email_placeholder', 'contact_form_subject_placeholder',
    'contact_form_message_placeholder', 'contact_form_submit_text', 'contact_form_success_message', 'contact_form_error_message',
    'posts_per_page', 'projects_per_page', 'search_enabled', 'contact_enabled'
]);

function retiredProfileKey(key: string) {
    return key !== 'personal_bio' && (/^(personal_|intro_|social_)/.test(key) ||
        ['github_url', 'linkedin_url', 'twitter_url', 'instagram_url'].includes(key));
}

// 기존 미지원 값은 보존하고, 새 화면에서 명시적으로 저장한 설정만 사용한다.
function storageKey(key: string) {
    return Object.hasOwn(features, key) ? prefix + key : key;
}

function defaultVisibility(key: string) {
    return Object.hasOwn(features, key) && !privateFeatures.has(key) && !key.startsWith('contact_');
}

function activeSettings(rows, publicOnly: boolean) {
    const keys = new Set(rows.map(row => row.setting_key));
    return rows.flatMap(row => {
        const key = row.setting_key;
        if (typeof key !== 'string') return [];
        const lower = key.trim().toLowerCase();
        if (privateEditorKeys.has(lower) && (publicOnly || lower !== key)) return [];
        if (Object.hasOwn(features, lower) || lower === 'enable_2fa') {
            if (publicOnly || lower !== key || keys.has(prefix + key)) return [];
            if (key === 'enable_2fa' && row.setting_type !== 'boolean') return [];
            return [{ ...row, inactive: true }];
        }
        if (retiredProfileKey(lower)) return [];
        if (!lower.startsWith(prefix)) return publicOnly && !publicKeys.has(key) ? [] : [row];
        if (lower !== key) return [];
        const name = key.slice(prefix.length);
        if (!Object.hasOwn(features, name) || (publicOnly && privateFeatures.has(name))) return [];
        return [{ ...row, setting_key: name }];
    });
}

function validateFeature(key: string, raw: unknown, isPublic?: boolean) {
    const lower = key.toLowerCase();
    if (retiredProfileKey(lower)) return { error: '연락처·소셜 링크 전용 관리 화면을 이용해 주세요.' };
    if (alwaysPublic.has(lower)) {
        if (key !== lower || ![true, false, 1, 0, '1', '0', 'true', 'false'].includes(raw as string)) {
            return { error: '기능 사용 여부를 확인해 주세요.' };
        }
        return { config: { type: 'boolean', value: [true, 1, '1', 'true'].includes(raw as string), is_public: true } };
    }
    if (lower === 'enable_2fa' || lower.startsWith(prefix) || (Object.hasOwn(features, lower) && lower !== key)) {
        return { error: '전용 관리 화면에서 설정해 주세요.' };
    }
    if (!Object.hasOwn(features, key)) return validateEditorSetting(key, raw, isPublic);
    const type = features[key];
    if (privateFeatures.has(key) && isPublic) return { error: '운영 설정은 공개할 수 없습니다.' };
    let value = typeof raw === 'string' ? raw.trim() : raw;
    if (type === 'boolean' && typeof value !== 'boolean') {
        return { error: '기능 사용 여부를 확인해 주세요.' };
    }
    if (type === 'number') {
        if (typeof value !== 'number' || !Number.isInteger(value)) return { error: '정수를 입력해 주세요.' };
        if (key === 'max_login_attempts' && (value < 3 || value > 10)) return { error: '로그인 시도는 3~10회까지 허용합니다.' };
        if (key === 'session_timeout' && value !== 0 && (value < 5 || value > 720)) {
            return { error: '세션 유지 시간은 5~720분 또는 기본값 0을 입력해 주세요.' };
        }
    }
    if (type === 'string') {
        if (typeof value !== 'string') return { error: '문자열을 입력해 주세요.' };
        if (key.endsWith('_color') && value && !/^#[0-9a-f]{6}$/i.test(value)) return { error: '색상 코드를 확인해 주세요.' };
        if (key === 'font_family' && !['system', 'sans', 'serif', 'mono'].includes(value)) return { error: '글꼴을 선택해 주세요.' };
        if (key === 'dark_mode' && !['system', 'light', 'dark'].includes(value)) return { error: '테마를 선택해 주세요.' };
        if (key === 'contact_phone' && value && !/^(?=.*\d)[+\d(). -]{3,40}$/.test(value)) return { error: '전화번호를 확인해 주세요.' };
        if (key === 'contact_address' && (value.length > 200 || /[\x00-\x1f]/.test(value))) return { error: '주소는 한 줄로 200자 이내로 입력해 주세요.' };
    }
    if (key === 'allowed_file_types') {
        if (!Array.isArray(value) || !value.length || value.length > imageTypes.length || !value.every(v => imageTypes.includes(v))) {
            return { error: '허용할 이미지 형식을 하나 이상 선택해 주세요.' };
        }
        value = imageTypes.filter(v => (raw as unknown[]).includes(v));
    }
    const visible = privateFeatures.has(key) ? false : isPublic;
    return { config: { type, value, is_public: visible } };
}

module.exports = { storageKey, activeSettings, validateFeature, defaultVisibility };
export {};
