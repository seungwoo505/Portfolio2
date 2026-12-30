import { displayNumber } from '../utils/display-options';
const { executeQuery, executeQuerySingle } = require('./db-utils');
const SiteSettings = require('./site-settings');

const statuses = ['pending', 'approved', 'hidden'];

function commentInput(input) {
    if (typeof input?.author !== 'string' || typeof input?.body !== 'string') return null;
    const author = input.author.trim();
    const body = input.body.trim();
    if (!author || author.length > 40 || /[\x00-\x1f]/.test(author)) return null;
    if (!body || body.length > 1500 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(body)) return null;
    return { author, body };
}

async function commentSettings() {
    const settings = await SiteSettings.getPublicSettings();
    return {
        enabled: settings.enable_comments === true && ![false, 0, '0', 'false'].includes(settings.enable_blog),
        limit: displayNumber(settings.display_options, 'commentsPerPage')
    };
}

async function submit(slug: string, { author, body }) {
    const result = await executeQuery(`
        INSERT INTO blog_comments (post_id, author, body)
        SELECT id, ?, ? FROM blog_posts WHERE slug = ? AND is_published = TRUE
    `, [author, body, slug]);
    return result.affectedRows === 1;
}

async function publicList(slug: string, before: number, limit: number) {
    const post = await executeQuerySingle(
        'SELECT id FROM blog_posts WHERE slug = ? AND is_published = TRUE', [slug]
    );
    if (!post) return null;
    return executeQuery(`
        SELECT c.id, c.author, c.body, c.created_at
        FROM blog_comments c JOIN blog_posts p ON p.id = c.post_id
        WHERE p.id = ? AND p.is_published = TRUE AND c.status = 'approved' AND c.id < ?
        ORDER BY c.id DESC LIMIT ?
    `, [post.id, before, limit + 1]);
}

async function adminList(status: string, before: number, limit: number) {
    return executeQuery(`
        SELECT c.id, c.author, c.body, c.status, c.created_at, p.title, p.slug, p.is_published
        FROM blog_comments c JOIN blog_posts p ON p.id = c.post_id
        WHERE c.status = ? AND c.id < ? ORDER BY c.id DESC LIMIT ?
    `, [status, before, limit + 1]);
}

function page(rows, limit: number) {
    return { success: true, data: rows.slice(0, limit), next: rows.length > limit ? rows[limit - 1].id : null };
}

function cursor(query) {
    const before = Number(query.before);
    return Number.isSafeInteger(before) && before > 0 ? before : 2147483648;
}

async function moderate(id: number, status: string) {
    const result = await executeQuery('UPDATE blog_comments SET status = ? WHERE id = ?', [status, id]);
    if (result.affectedRows === 1) return true;
    // -FOUND_ROWS에서는 이미 같은 상태인 댓글도 변경 행 수가 0이다.
    const existing = await executeQuerySingle('SELECT status FROM blog_comments WHERE id = ?', [id]);
    return existing?.status === status;
}

async function remove(id: number) {
    const result = await executeQuery('DELETE FROM blog_comments WHERE id = ?', [id]);
    return result.affectedRows === 1;
}

module.exports = { statuses, commentInput, commentSettings, submit, publicList, adminList, page, cursor, moderate, remove };
export {};
