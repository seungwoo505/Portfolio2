import { webAddress } from '../utils/social-link';
import { syncImages } from './media';
const { executeQuery, executeQuerySingle, executeConnectionQuery, executeConnectionQuerySingle } = require('./db-utils');
const { withPersonalInfoWriteLock } = require('./personal-info-lock');

const profileFields = [
    'name',
    'full_name',
    'title',
    'bio',
    'about',
    'email',
    'phone',
    'location',
    'avatar_url',
    'resume_url',
    'github_url',
    'linkedin_url',
    'twitter_url',
    'instagram_url'
];

const normalizeProfileInput = (data: Record<string, any> = {}) => {
    const normalized = { ...data };

    if (normalized.full_name !== undefined && normalized.name === undefined) {
        normalized.name = normalized.full_name;
    }
    if (normalized.name !== undefined && normalized.full_name === undefined) {
        normalized.full_name = normalized.name;
    }
    if (normalized.profile_image !== undefined && normalized.avatar_url === undefined) {
        normalized.avatar_url = normalized.profile_image;
    }

    return normalized;
};

const formatProfile = (profile: Record<string, any> | null) => {
    if (!profile) {
        return null;
    }

    const fields = { ...profile };
    for (const key of ['email', 'phone', 'github_url', 'linkedin_url', 'twitter_url', 'instagram_url']) delete fields[key];
    const fullName = profile.full_name || profile.name || null;
    const avatarUrl = profile.avatar_url || null;

    return {
        ...fields,
        name: profile.name || fullName,
        full_name: fullName,
        avatar_url: avatarUrl,
        profile_image: avatarUrl
    };
};

const PersonalInfo = {
    /**
     * @description 개인 정보 모델에서 데이터를 조회한다.
     * @returns {Promise<any>} 처리 결과
     */
    async get({ publicOnly = false } = {}) {
        if (!publicOnly) return formatProfile(await executeQuerySingle('SELECT * FROM personal_info ORDER BY id DESC LIMIT 1'));
        const [row, links] = await Promise.all([
            executeQuerySingle(`SELECT id, name, full_name, bio, title, about, location, avatar_url, resume_url,
                (SELECT setting_value FROM site_settings WHERE setting_key='contact_email' AND is_public=TRUE) AS email,
                (SELECT setting_value FROM site_settings WHERE setting_key='feature.contact_phone' AND is_public=TRUE) AS phone
                FROM personal_info ORDER BY id DESC LIMIT 1`),
            executeQuery('SELECT id, platform, url FROM social_links WHERE is_active = TRUE ORDER BY display_order, id')
        ]);
        const visible = links.filter(link => webAddress(link.url));
        if (!row && !visible.length) return null;
        const social = Object.fromEntries(['github', 'twitter', 'linkedin', 'instagram'].map(key =>
            [key + '_url', visible.find(link => link.platform.toLowerCase() === key)?.url ?? null]));
        return { ...formatProfile(row), email: row?.email, phone: row?.phone, ...social, social_links: visible };
    },

    /**
     * @description 개인 정보 모델의 정보를 수정한다.
      * @param {*} data 입력값
     * @returns {Promise<any>} 처리 결과
     */
    async update(data) {
        const normalized = normalizeProfileInput(data);
        return await withPersonalInfoWriteLock(async connection => {
            const getCurrent = async () => {
                const record: Record<string, any> | null = formatProfile(await executeConnectionQuerySingle(
                    connection, 'SELECT * FROM personal_info ORDER BY id DESC LIMIT 1'
                ));
                if (record && normalized.avatar_url !== undefined) await syncImages(connection, 'profile', record.id, record);
                return record;
            };
            const existingData = await executeConnectionQuerySingle(
                connection, 'SELECT id FROM personal_info ORDER BY id DESC LIMIT 1'
            );

            if (existingData) {
                const updateFields = [];
                const updateValues = [];

                for (const field of profileFields) {
                    if (normalized[field] !== undefined) {
                        updateFields.push(`${field} = ?`);
                        updateValues.push(normalized[field]);
                    }
                }

                if (updateFields.length === 0) return await getCurrent();

                updateFields.push('updated_at = NOW()');
                updateValues.push(existingData.id);

                await executeConnectionQuery(
                    connection,
                    `UPDATE personal_info SET ${updateFields.join(', ')} WHERE id = ?`,
                    updateValues
                );
                return await getCurrent();
            }

            const insertValues = profileFields.map((field) => (
                normalized[field] === undefined ? null : normalized[field]
            ));

            await executeConnectionQuery(connection, `
                INSERT INTO personal_info (${profileFields.join(', ')}, created_at, updated_at)
                VALUES (${profileFields.map(() => '?').join(', ')}, NOW(), NOW())
            `, insertValues);

            return await getCurrent();
        });
    }
};

module.exports = PersonalInfo;
export {};
