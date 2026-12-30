import { refreshReadingTimes } from '../blog-posts/reading-time';
import { conflict, mergeCopy, revision } from './concurrency';
import { validCanonicalPair } from '../../utils/editor-settings';
import { syncImages } from '../media';
import { imageSettings } from '../../utils/upload/content';
const {
    createQueryContext,
    defaultQueryContext,
    executeQuery,
    executeTransaction,
    hasOwn
} = require('./common');
const { storageKey, defaultVisibility } = require('../../utils/site-features');
const { parseSettingValue, serializeSettingValue } = require('./values');
const { normalizeSettingValue } = require('../../utils/setting-values');

module.exports = {
    /**
     * @description 사이트 설정 모델에 값을 저장한다.
     * @param {*} key 입력값
     * @param {*} value 입력값
     * @param {*} type 입력값
     * @param {*} is_public 입력값
     * @param {*} description 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async set(key, value, type = 'string', is_public = false, description = undefined, db = defaultQueryContext) {
        const stringValue = serializeSettingValue(value, type);
        const query = `
            INSERT INTO site_settings (setting_key, setting_value, setting_type, is_public, description)
            VALUES (?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE 
            setting_value = VALUES(setting_value),
            setting_type = VALUES(setting_type),
            is_public = VALUES(is_public),
            ${description !== undefined ? 'description = VALUES(description),' : ''}
            updated_at = NOW()
        `;
        await db.query(query, [storageKey(key), stringValue, type, is_public, description ?? null]);
        return await db.querySingle('SELECT * FROM site_settings WHERE setting_key = ?', [storageKey(key)]);
    },

    /**
     * @description 여러 사이트 설정을 하나의 트랜잭션으로 저장한다.
     * @param {*} settings 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async setMany(settings) {
        return await executeTransaction(async (connection) => {
            const db = createQueryContext(connection);
            const updatedSettings = [];
            if (settings.canonical_scope || settings.canonical_url) {
                const rows = await db.query(
                    "SELECT setting_key, setting_value FROM site_settings WHERE setting_key IN ('canonical_scope', 'canonical_url') FOR UPDATE"
                );
                const current = Object.fromEntries(rows.map(row => [row.setting_key, row.setting_value]));
                if (!validCanonicalPair(settings.canonical_scope?.value ?? current.canonical_scope,
                    settings.canonical_url?.value ?? current.canonical_url)) {
                    throw Object.assign(new Error('전체 적용 시 정규 URL은 경로가 없는 HTTPS 도메인을 입력해 주세요.'),
                        { code: 'INVALID_SETTING_VALUE' });
                }
            }

            for (const [key, config] of Object.entries(settings) as Array<[string, Record<string, any>]>) {
                const existing = await db.querySingle(
                    'SELECT * FROM site_settings WHERE setting_key = ? FOR UPDATE', [storageKey(key)]
                );
                if (Object.hasOwn(config, 'revision') && config.revision !== revision(existing)) conflict();
                const value = key === 'page_content' && config.base
                    ? mergeCopy(existing ? parseSettingValue(existing) ?? {} : {}, config.base, config.value)
                    : config.value;
                const type = config.type ?? existing?.setting_type ?? 'string';
                let isPublic = config.is_public ?? (existing ? existing.is_public ?? false : defaultVisibility(key));
                if (!existing && config.is_public === undefined && defaultVisibility(key)) {
                    const previous = await db.querySingle(
                        'SELECT * FROM site_settings WHERE setting_key = ? FOR UPDATE', [key]
                    );
                    if (previous) isPublic = previous.is_public ?? false;
                }
                const normalized = normalizeSettingValue(key, value, type);
                if (normalized.error) {
                    throw Object.assign(new Error(normalized.error), { code: 'INVALID_SETTING_VALUE' });
                }
                const oldLimit = Number(existing?.setting_value);
                if (key === 'session_timeout' && Number.isInteger(oldLimit) && oldLimit >= 5 && oldLimit <= 720
                    && (normalized.value === 0 || normalized.value > oldLimit)) {
                    // 제한 완화 전에 이전 정책으로 이미 만료된 세션을 영구 종료한다.
                    await db.query(`
                        UPDATE admin_sessions SET revoked_at = NOW()
                        WHERE revoked_at IS NULL AND expires_at > NOW()
                            AND created_at <= DATE_SUB(NOW(), INTERVAL ? MINUTE)
                    `, [oldLimit]);
                }
                const setting = await this.set(
                    key,
                    normalized.value,
                    type,
                    isPublic,
                    config.description,
                    db
                );
                if (key === 'display_options') {
                    await refreshReadingTimes(db, existing && parseSettingValue(existing), normalized.value);
                }
                if (imageSettings.includes(key)) await syncImages(connection, 'settings', key, { [key]: { value: normalized.value } });
                updatedSettings.push(setting);
            }

            return updatedSettings;
        });
    },

    /**
     * @description 사이트 설정 모델의 정보를 수정한다.
     * @param {*} key 입력값
     * @param {*} updates 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async update(key, updates) {
        const updateFields = [];
        const updateValues = [];
        const settingValueProvided = hasOwn(updates, 'setting_value') && updates.setting_value !== undefined;
        const settingType = hasOwn(updates, 'setting_type') ? updates.setting_type : undefined;

        if (settingValueProvided) {
            let stringValue = updates.setting_value;
            if (updates.setting_value !== null) {
                if (settingType === 'json' && typeof updates.setting_value !== 'string') {
                    stringValue = JSON.stringify(updates.setting_value);
                } else if (settingType === 'boolean') {
                    stringValue = updates.setting_value ? 'true' : 'false';
                } else {
                    stringValue = String(updates.setting_value);
                }
            }
            updateFields.push('setting_value = ?');
            updateValues.push(stringValue);
        }

        if (hasOwn(updates, 'setting_type') && updates.setting_type !== undefined) {
            updateFields.push('setting_type = ?');
            updateValues.push(updates.setting_type);
        }
        if (hasOwn(updates, 'is_public') && updates.is_public !== undefined) {
            updateFields.push('is_public = ?');
            updateValues.push(updates.is_public);
        }
        if (hasOwn(updates, 'description') && updates.description !== undefined) {
            updateFields.push('description = ?');
            updateValues.push(updates.description);
        }

        if (updateFields.length === 0) {
            return await this.get(key);
        }

        updateFields.push('updated_at = NOW()');
        updateValues.push(storageKey(key));

        const query = `UPDATE site_settings SET ${updateFields.join(', ')} WHERE setting_key = ?`;
        await executeQuery(query, updateValues);
        return await this.get(key);
    },

    /**
     * @description 사이트 설정 모델에서 항목을 삭제한다.
     * @param {*} key 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async delete(key) {
        await executeQuery('DELETE FROM site_settings WHERE setting_key = ?', [storageKey(key)]);
    },

    /**
     * @description 사이트 설정 모델에 여러 항목을 한 번에 저장한다.
     * @param {*} settings 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async setBulk(settings) {
        for (const { key, value, type, is_public, description } of settings) {
            await this.set(key, value, type, is_public, description);
        }
    }
};
export {};
