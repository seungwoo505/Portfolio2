import { syncImages } from '../media';
import { referencedFiles } from '../../utils/upload/content';
const {
    createQueryContext,
    createUniqueSlug,
    executeTransaction,
    hasOwn,
    normalizeOptionalUrl
} = require('./common');
const { normalizeTagNames } = require('../../utils/tag-names');
const { withSlugRetry } = require('../../utils/slug');
const { requireCreatedRecord } = require('../db-utils/created-record');

const replaceImages = async (db, projectId, images) => {
    if (images === undefined) return;
    await db.query('DELETE FROM project_images WHERE project_id = ?', [projectId]);
    if (images.length) {
        await db.query('INSERT INTO project_images (project_id, image_url, alt_text, display_order) VALUES ' +
            images.map(() => '(?, ?, ?, ?)').join(', '),
            images.flatMap((image, index) => [projectId, image.image_url.trim(), image.alt_text?.trim() || null, index]));
    }
};

const serializeContentJson = (value) => {
    if (value === undefined || value === null || value === '') {
        return null;
    }

    if (typeof value === 'string') {
        return value;
    }

    return JSON.stringify(value);
};

module.exports = {
    /**
     * @description 새 프로젝트를 생성하고 생성된 ID를 반환한다.
     * @param {Object} data 프로젝트 데이터
     * @returns {Promise<number|object>} 신규 프로젝트 ID 또는 요청한 전체 레코드
     */
    async create(data, { returnRecord = false } = {}) {
        const normalizedTags = normalizeTagNames(data.tags);
        const { title, slug: providedSlug, description, detailed_description, content, content_json, content_html, content_text, excerpt, meta_description, thumbnail_image, featured_image, demo_url, project_url, github_url, start_date, end_date, is_ongoing, status, is_featured, is_published, display_order, meta_keywords, tags } = data;
        const finalDemoUrl = demo_url || project_url;

        return await withSlugRetry('projects', insert => executeTransaction(async (connection) => {
            const db = createQueryContext(connection);
            const slug = await createUniqueSlug({
                value: title,
                providedSlug,
                fallback: 'project',
                maxLength: 255,
                exists: async candidate => !!(await db.querySingle(
                    'SELECT id FROM projects WHERE slug = ? LIMIT 1',
                    [candidate]
                ))
            });

            const sanitizedData = [
                title || null,
                slug || null,
                description || null,
                detailed_description || null,
                content || null,
                serializeContentJson(content_json),
                content_html || null,
                content_text || null,
                excerpt || null,
                meta_description || null,
                thumbnail_image || null,
                featured_image || null,
                finalDemoUrl || null,
                github_url || null,
                start_date || null,
                end_date || null,
                status ? status === 'in_progress' : Boolean(is_ongoing),
                status || (is_ongoing ? 'in_progress' : 'completed'),
                is_featured || false,
                is_published || false,
                display_order || 0,
                meta_keywords || null,
                data.is_operating ?? false, data.period_label?.trim() || null, data.legacy_cover_file || null,
                data.meta_title || null
            ];

            const query = `
                INSERT INTO projects (title, slug, description, detailed_description, content, content_json, content_html, content_text, excerpt, meta_description, thumbnail_image, featured_image, demo_url, github_url, start_date, end_date, is_ongoing, status, is_featured, is_published, display_order, meta_keywords, is_operating, period_label, legacy_cover_file, meta_title)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `;
            const result = await insert(() => db.query(query, sanitizedData));
            const projectId = result.insertId;

            if (normalizedTags.length > 0) {
                await this.updateTags(projectId, normalizedTags, db);
            }

            await replaceImages(db, projectId, data.images);
            if (referencedFiles('project', data).size) await syncImages(connection, 'project', projectId, data);
            return returnRecord ? requireCreatedRecord(await this.getById(projectId, db)) : projectId;
        }));
    },

    /**
     * @description 프로젝트 레코드를 업데이트하고 최신 데이터를 반환한다.
     * @param {number} id 수정할 프로젝트 ID
     * @param {Object} data 업데이트할 필드 값
     * @returns {Promise<Object>} 갱신된 프로젝트 정보
     */
    async update(id, data) {
        const normalizedTags = normalizeTagNames(data.tags);
        const { title, slug: providedSlug, description, detailed_description, content, excerpt, meta_description, thumbnail_image, featured_image, demo_url, project_url, github_url, start_date, end_date, is_ongoing, status, is_featured, is_published, display_order, meta_keywords } = data;
        const reset = content === undefined ? undefined : null;
        const { content_json = reset, content_html = reset, content_text = content } = data;
        const finalDemoUrl = hasOwn(data, 'demo_url')
            ? demo_url
            : (hasOwn(data, 'project_url') ? project_url : undefined);

        return await executeTransaction(async (connection) => {
            const db = createQueryContext(connection);
            const updateImages = ['content', 'content_json', 'content_html', 'detailed_description', 'featured_image', 'thumbnail_image', 'images']
                .some(field => hasOwn(data, field));
            const checkDates = (start_date && end_date === undefined) || (end_date && start_date === undefined);
            // 슬러그 중복 조회로 읽기 시점이 고정되기 전에 같은 프로젝트의 갤러리·본문 수정을 직렬화한다.
            if (checkDates || updateImages) {
                const previous = await db.querySingle('SELECT start_date, end_date FROM projects WHERE id = ? FOR UPDATE', [id]);
                const start = start_date ?? previous?.start_date;
                const end = end_date ?? previous?.end_date;
                if (checkDates && start && end && start > end) {
                    throw Object.assign(new Error('종료일은 시작일보다 빠를 수 없습니다.'), { code: 'INVALID_PROJECT_DATES' });
                }
            }
            let slug = null;

            if (providedSlug !== undefined) {
                slug = await createUniqueSlug({
                    value: title,
                    providedSlug,
                    fallback: 'project',
                    maxLength: 255,
                    exists: async candidate => !!(await db.querySingle(
                        'SELECT id FROM projects WHERE slug = ? AND id != ? LIMIT 1',
                        [candidate, id]
                    ))
                });
            }

            const updateFields = [];
            const updateValues = [];

            if (title !== undefined) {
                updateFields.push('title = ?');
                updateValues.push(title);
            }
            if (providedSlug !== undefined) {
                updateFields.push('slug = ?');
                updateValues.push(slug);
            }
            if (description !== undefined) updateFields.push('description = ?'), updateValues.push(description);
            if (detailed_description !== undefined) updateFields.push('detailed_description = ?'), updateValues.push(detailed_description);
            if (content !== undefined) updateFields.push('content = ?'), updateValues.push(content);
            if (content_json !== undefined) updateFields.push('content_json = ?'), updateValues.push(serializeContentJson(content_json));
            if (content_html !== undefined) updateFields.push('content_html = ?'), updateValues.push(content_html);
            if (content_text !== undefined) updateFields.push('content_text = ?'), updateValues.push(content_text);
            if (excerpt !== undefined) updateFields.push('excerpt = ?'), updateValues.push(excerpt);
            if (data.meta_title !== undefined) updateFields.push('meta_title = ?'), updateValues.push(data.meta_title || null);
            if (meta_description !== undefined) updateFields.push('meta_description = ?'), updateValues.push(meta_description);
            if (thumbnail_image !== undefined) updateFields.push('thumbnail_image = ?'), updateValues.push(thumbnail_image);
            if (featured_image !== undefined) updateFields.push('featured_image = ?'), updateValues.push(featured_image);
            if (finalDemoUrl !== undefined) updateFields.push('demo_url = ?'), updateValues.push(normalizeOptionalUrl(finalDemoUrl));
            if (github_url !== undefined) updateFields.push('github_url = ?'), updateValues.push(github_url);
            if (start_date !== undefined) updateFields.push('start_date = ?'), updateValues.push(start_date);
            if (end_date !== undefined) updateFields.push('end_date = ?'), updateValues.push(end_date);
            if (status !== undefined || is_ongoing !== undefined) {
                updateFields.push('is_ongoing = ?');
                updateValues.push(status ? status === 'in_progress' : Boolean(is_ongoing));
                if (status || is_ongoing) {
                    updateFields.push('status = ?');
                    updateValues.push(status || 'in_progress');
                } else {
                    // 진행 여부만 저장하는 이전 편집기에서도 예정 상태를 유지한다.
                    updateFields.push("status = CASE WHEN status IN ('planned', 'on_hold') THEN status ELSE 'completed' END");
                }
            }
            if (data.is_operating !== undefined) updateFields.push('is_operating = ?'), updateValues.push(data.is_operating);
            if (data.period_label !== undefined) updateFields.push('period_label = ?'), updateValues.push(data.period_label?.trim() || null);
            if (data.legacy_cover_file !== undefined) updateFields.push('legacy_cover_file = ?'), updateValues.push(data.legacy_cover_file || null);
            if (is_featured !== undefined) {
                updateFields.push('is_featured = ?'), updateValues.push(is_featured);
            }
            if (is_published !== undefined) updateFields.push('is_published = ?'), updateValues.push(is_published);
            if (display_order !== undefined) updateFields.push('display_order = ?'), updateValues.push(display_order);
            if (meta_keywords !== undefined) updateFields.push('meta_keywords = ?'), updateValues.push(meta_keywords);

            if (updateFields.length > 0) {
                updateFields.push('updated_at = NOW()');

                const query = `UPDATE projects SET ${updateFields.join(', ')} WHERE id = ?`;
                updateValues.push(id);

                await db.query(query, updateValues);
            }

            if (hasOwn(data, 'tags')) {
                await this.updateTags(id, normalizedTags, db);
            }
            await replaceImages(db, id, data.images);
            const record = await this.getById(id, db);
            if (record && updateImages) await syncImages(connection, 'project', id, record);
            return record;
        });
    },

    /**
     * @description 프로젝트와 연관된 하위 데이터를 모두 삭제한다.
     * @param {number} id 삭제할 프로젝트 ID
     * @returns {Promise<void>}
     */
    async delete(id) {
        await executeTransaction(async (connection) => {
            const db = createQueryContext(connection);

            await db.querySingle('SELECT id FROM projects WHERE id = ? FOR UPDATE', [id]);
            await db.query('DELETE FROM project_skills WHERE project_id = ?', [id]);
            await db.query('DELETE FROM project_images WHERE project_id = ?', [id]);
            await db.query("DELETE FROM tag_usage WHERE content_type = 'project' AND content_id = ?", [id]);
            await db.query('DELETE FROM projects WHERE id = ?', [id]);
            await syncImages(connection, 'project', id);
            await db.query('UPDATE tags t LEFT JOIN (SELECT tag_id, COUNT(*) cnt FROM tag_usage GROUP BY tag_id) u ON t.id = u.tag_id SET t.usage_count = COALESCE(u.cnt, 0)');
        });
    }
};
export {};
