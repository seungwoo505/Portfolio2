import { readReadingOptions, readingTime } from './reading-time';
import { syncImages } from '../media';
import { referencedFiles } from '../../utils/upload/content';
import { currentPublicationTime } from '../../utils/content-dates';

const {
    createQueryContext,
    createUniqueSlug,
    crypto,
    executeTransaction
} = require('./common');
const { normalizeTagNames } = require('../../utils/tag-names');
const { withSlugRetry } = require('../../utils/slug');
const { requireCreatedRecord } = require('../db-utils/created-record');

const serializeContentJson = (value) => {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    if (typeof value === 'string') return value;
    return JSON.stringify(value);
};

module.exports = {
    /**
     * @description 블로그 글을 생성하는 내부 헬퍼.
     * @param {Object} data 블로그 글 데이터
     * @returns {Promise<number|object>} 생성된 글 ID 또는 요청한 전체 레코드
     */
    async _create(data, { returnRecord = false } = {}) {
        const normalizedTags = normalizeTagNames(data.tags);
        const { title, slug, excerpt, content, content_json, content_html, content_text, featured_image, is_published, is_featured, meta_title, meta_description, meta_keywords, tags } = data;
        const uuid = crypto.randomUUID();

        return await withSlugRetry('blog_posts', insert => executeTransaction(async (connection) => {
            const db = createQueryContext(connection);
            const options = await readReadingOptions(db);
            const finalSlug = await createUniqueSlug({
                value: title,
                providedSlug: slug,
                fallback: 'post',
                maxLength: 255,
                exists: async candidate => !!(await db.querySingle(
                    'SELECT id FROM blog_posts WHERE slug = ? LIMIT 1',
                    [candidate]
                ))
            });

            const reading_time = readingTime(content_text || content, options);

            const query = `
                INSERT INTO blog_posts (uuid, title, slug, excerpt, content, content_json, content_html, content_text, featured_image, is_published, is_featured, reading_time, meta_title, meta_description, meta_keywords, published_at, home_order, heading_mode)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `;

            const published_at = is_published ? currentPublicationTime() : null;
            const values = [
                uuid, title, finalSlug, excerpt, content,
                serializeContentJson(content_json), content_html, content_text,
                featured_image, is_published || false, is_featured || false,
                reading_time, meta_title, meta_description, meta_keywords, published_at, data.home_order ?? 0, data.heading_mode ?? 'auto'
            ].map(value => value === undefined ? null : value);
            const result = await insert(() => db.query(query, values));

            if (normalizedTags.length > 0) {
                await this.updateTags(result.insertId, normalizedTags, db);
            }

            if (referencedFiles('blog', data).size) await syncImages(connection, 'blog', result.insertId, data);
            return returnRecord ? requireCreatedRecord(await this.getById(result.insertId, db)) : result.insertId;
        }));
    },

    /**
     * @description 블로그 글을 업데이트하는 내부 헬퍼.
     * @param {number} id 블로그 글 ID
     * @param {Object} data 업데이트할 데이터
     * @returns {Promise<void>}
     */
    async _update(id, data) {
        const normalizedTags = normalizeTagNames(data.tags);
        const { title, slug, excerpt, content, featured_image, is_published, is_featured, meta_title, meta_description, meta_keywords, tags } = data;
        const reset = content === undefined ? undefined : null;
        const { content_json = reset, content_html = reset, content_text = content } = data;

        return await executeTransaction(async (connection) => {
            const db = createQueryContext(connection);
            const options = content !== undefined || content_text !== undefined ? await readReadingOptions(db) : null;
            const updateImages = ['content', 'content_json', 'content_html', 'featured_image'].some(field => Object.hasOwn(data, field));
            if (updateImages) await db.querySingle('SELECT id FROM blog_posts WHERE id = ? FOR UPDATE', [id]);
            let finalSlug = null;
            const updateFields = [];
            const updateValues = [];

            if (slug !== undefined) {
                finalSlug = await createUniqueSlug({
                    value: title,
                    providedSlug: slug,
                    fallback: 'post',
                    maxLength: 255,
                    exists: async candidate => !!(await db.querySingle(
                        'SELECT id FROM blog_posts WHERE slug = ? AND id != ? LIMIT 1',
                        [candidate, id]
                    ))
                });
            }

            const pushField = (field, value) => {
                if (value !== undefined) {
                    updateFields.push(`${field} = ?`);
                    updateValues.push(value);
                }
            };

            pushField('title', title);
            if (slug !== undefined) {
                pushField('slug', finalSlug);
            }
            pushField('excerpt', excerpt);
            pushField('content_json', serializeContentJson(content_json));
            pushField('content_html', content_html);
            pushField('content_text', content_text);
            pushField('featured_image', featured_image);
            pushField('is_published', is_published);
            pushField('is_featured', is_featured);
            pushField('home_order', data.home_order);
            pushField('heading_mode', data.heading_mode);
            pushField('meta_title', meta_title);
            pushField('meta_description', meta_description);
            pushField('meta_keywords', meta_keywords);

            pushField('content', content);
            if (options) {
                const body = content_text || (content === undefined
                    ? (await db.querySingle('SELECT content FROM blog_posts WHERE id = ? FOR UPDATE', [id]))?.content : content);
                pushField('reading_time', readingTime(body, options));
            }

            if (is_published !== undefined) {
                updateFields.push(`published_at = ${is_published ? 'COALESCE(published_at, ?)' : 'NULL'}`);
                if (is_published) updateValues.push(currentPublicationTime());
            }

            if (updateFields.length > 0) {
                updateFields.push('updated_at = NOW()');
                updateValues.push(id);

                await db.query(`UPDATE blog_posts SET ${updateFields.join(', ')} WHERE id = ?`, updateValues);
            }

            if (tags !== undefined) {
                await this.updateTags(id, normalizedTags, db);
            }
            const record = await this.getById(id, db);
            if (record && updateImages) {
                await syncImages(connection, 'blog', id, record);
            }
            return record;
        });
    },

    /**
     * @description 블로그 글을 삭제하는 내부 헬퍼.
     * @param {number} id 블로그 글 ID
     * @returns {Promise<void>}
     */
    async _delete(id) {
        await executeTransaction(async (connection) => {
            const db = createQueryContext(connection);

            await db.querySingle('SELECT id FROM blog_posts WHERE id = ? FOR UPDATE', [id]);
            await db.query("DELETE FROM tag_usage WHERE content_type = 'blog_post' AND content_id = ?", [id]);
            await db.query('DELETE FROM blog_posts WHERE id = ?', [id]);
            await syncImages(connection, 'blog', id);
            await db.query('UPDATE tags t LEFT JOIN (SELECT tag_id, COUNT(*) cnt FROM tag_usage GROUP BY tag_id) u ON t.id = u.tag_id SET t.usage_count = COALESCE(u.cnt, 0)');
        });
    },

    /**
     * @description 블로그 글을 생성하고 캐시를 무효화한다.
     * @param {Object} data 블로그 글 데이터
     * @returns {Promise<number|object>} 생성된 글 ID 또는 요청한 전체 레코드
     */
    async create(data, { returnRecord = false } = {}) {
        const result = await this._create(data, { returnRecord });
        await this.invalidateCache();
        return result;
    },

    /**
     * @description 블로그 글을 수정하고 관련 캐시를 갱신한다.
     * @param {number} id 블로그 글 ID
     * @param {Object} data 수정할 데이터
     * @returns {Promise<void>}
     */
    async update(id, data) {
        const result = await this._update(id, data);
        await this.invalidateCache(id);
        return result;
    },

    /**
     * @description 블로그 글을 삭제하고 관련 캐시를 무효화한다.
     * @param {number} id 블로그 글 ID
     * @returns {Promise<void>}
     */
    async delete(id) {
        const result = await this._delete(id);
        await this.invalidateCache(id);
        return result;
    }
};
export {};
