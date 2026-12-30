import { validCanonicalPair } from '../../../utils/editor-settings';
import { parseFlag, validateTextFields } from '../../../utils/write-validation';

const { normalizeSettingValue } = require('../../../utils/setting-values');
const { validateFeature } = require('../../../utils/site-features');
const { SHOWCASE_KEY } = require('../../../utils/contribution-showcase');

const allowedSettingTypes = new Set(['string', 'number', 'boolean', 'json']);
const settingKeyMaxLength = 120;
const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

const normalizeSettingConfig = (key, config) => {
    const settingKey = key.trim();
    if (settingKey.toLowerCase() === SHOWCASE_KEY) {
        return { error: '홈의 대표 PR과 전체 링크는 오픈소스 기여 관리에서 변경해 주세요.' };
    }
    if (!settingKey || settingKey.length > settingKeyMaxLength) {
        return {
            error: `설정 key는 1자 이상 ${settingKeyMaxLength}자 이하여야 합니다.`
        };
    }

    if (!config || typeof config !== 'object' || Array.isArray(config)) {
        return {
            error: '각 설정은 유효한 key와 설정 객체를 가져야 합니다.'
        };
    }

    if (!hasOwn(config, 'value')) {
        return {
            error: `${settingKey} 설정에는 value가 필요합니다.`
        };
    }

    const type = hasOwn(config, 'type')
        ? String(config.type ?? '').trim().toLowerCase()
        : undefined;
    if (type !== undefined && !allowedSettingTypes.has(type)) {
        return {
            error: `${settingKey} 설정 타입은 string, number, boolean, json 중 하나여야 합니다.`
        };
    }

    const normalizedValue = normalizeSettingValue(settingKey, config.value, type);
    if (normalizedValue.error) return { error: normalizedValue.error };
    const value = normalizedValue.value;

    let isPublic;
    if (hasOwn(config, 'is_public')) {
        isPublic = parseFlag(config.is_public);
        if (isPublic === null) {
            return {
                error: `${settingKey} 공개 여부는 boolean이어야 합니다.`
            };
        }
    }

    const feature = validateFeature(settingKey, config.value, isPublic);
    if (feature?.error) return feature;

    if (hasOwn(config, 'base') && (settingKey !== 'page_content' ||
        validateFeature('page_content', config.base, true)?.error)) {
        return { error: '변경 전 페이지 문구를 확인해 주세요.' };
    }
    if (hasOwn(config, 'revision') && config.revision !== null &&
        (typeof config.revision !== 'string' || !/^[a-f0-9]{64}$/.test(config.revision))) {
        return { error: '설정 버전이 올바르지 않습니다.' };
    }

    let description;
    if (hasOwn(config, 'description')) {
        if (config.description !== null && config.description !== undefined && typeof config.description !== 'string') {
            return {
                error: `${settingKey} 설명은 문자열이어야 합니다.`
            };
        }
        description = typeof config.description === 'string' ? config.description.trim() : null;
        const error = validateTextFields({ description }, { description: 'text' });
        if (error) return { error };
    }

    return {
        key: settingKey,
        config: {
            value,
            type,
            is_public: isPublic,
            ...feature?.config,
            ...(hasOwn(config, 'base') && { base: config.base }),
            ...(hasOwn(config, 'revision') && { revision: config.revision }),
            description
        }
    };
};

const normalizeSettingsPayload = (settings) => {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
        return {
            error: 'settings 객체가 필요합니다.'
        };
    }

    const normalizedEntries = [];
    const keys = new Set();
    for (const [key, config] of Object.entries(settings)) {
        const result = normalizeSettingConfig(key, config);
        if (result.error) {
            return {
                error: result.error
            };
        }

        const name = result.key.toLowerCase();
        if (keys.has(name)) return { error: '같은 설정을 두 번 보낼 수 없습니다.' };
        keys.add(name);
        normalizedEntries.push([result.key, result.config]);
    }

    const normalized = Object.fromEntries(normalizedEntries);
    if (!validCanonicalPair(normalized.canonical_scope?.value, normalized.canonical_url?.value)) {
        return { error: '전체 적용 시 정규 URL은 경로가 없는 HTTPS 도메인을 입력해 주세요.' };
    }
    return { settings: normalized };
};

module.exports = {
    normalizeSettingConfig,
    normalizeSettingsPayload
};
export {};
