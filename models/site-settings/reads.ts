import { revision } from './concurrency';
const {
    executeQuery,
    executeQuerySingle
} = require('./common');
const { storageKey, activeSettings } = require('../../utils/site-features');
const { parseSettingValue } = require('./values');

module.exports = {
    /**
     * @description 사이트 설정 모델의 전체 목록을 조회한다.
     * @param {*} public_only 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async getAll(public_only = false) {
        const whereClause = public_only ? 'WHERE is_public = TRUE' : '';
        const rows = await executeQuery(`SELECT * FROM site_settings ${whereClause} ORDER BY setting_key ASC`);
        return activeSettings(rows, public_only);
    },

    /**
     * @description 사이트 설정 모델에서 값을 조회한다.
     * @param {*} key 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async get(key) {
        if (String(key).toLowerCase() === 'enable_2fa') return null;
        return await executeQuerySingle('SELECT * FROM site_settings WHERE setting_key = ?', [storageKey(key)]);
    },

    async getValue(key) {
        const setting = await this.get(key);
        if (!setting) return null;

        return parseSettingValue(setting);
    },

    async getPublicAccess() {
        const rows = await executeQuery(
            'SELECT setting_key, setting_value, setting_type FROM site_settings WHERE setting_key IN (?, ?, ?)',
            [storageKey('maintenance_mode'), 'enable_blog', 'enable_projects']
        );
        const values = Object.fromEntries(rows.map(row => [row.setting_key, parseSettingValue(row)]));
        const enabled = (key: string) => ![false, 0, '0', 'false'].includes(values[key]);
        return {
            maintenance: values[storageKey('maintenance_mode')] === true,
            blog: enabled('enable_blog'),
            projects: enabled('enable_projects')
        };
    },

    async getPublicSettings() {
        const settings = await this.getAll(true);

        return Object.fromEntries(settings.map(setting => [
            setting.setting_key, parseSettingValue(setting)
        ]));
    },

    /**
     * @description 사이트 설정 모델의 모든 설정을 조회한다.
     * @returns {Promise<any>} 처리 결과
     */
    async getAllSettings() {
        const settings = await this.getAll(false);

        return Object.fromEntries(settings.map(setting => [
            setting.setting_key, {
                value: parseSettingValue(setting),
                revision: setting.inactive ? null : revision(setting),
                ...(setting.inactive ? { inactive: true } : {}),
                type: setting.setting_type,
                is_public: setting.is_public,
                description: setting.description,
                updated_at: setting.updated_at
            }
        ]));
    },

    /**
     * @description 사이트 설정 모델에서 패턴으로 조회한다.
     * @param {*} pattern 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async getByPattern(pattern) {
        return await executeQuery(`
            SELECT * FROM site_settings 
            WHERE setting_key LIKE ?
            ORDER BY setting_key ASC
        `, [`%${pattern}%`]);
    }
};
export {};
