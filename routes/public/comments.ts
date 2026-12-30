const express = require('express');
const { badRequest, notFound, preventContentCaching } = require('./common');
const { commentLimiter } = require('../../middleware/rate-limiters');
const { isValidSlug } = require('../../utils/slug');
const Comments = require('../../models/blog-comments');
const router = express.Router();

/**
 * @swagger
 * /public/posts/{slug}/comments:
 *   parameters:
 *     - { name: slug, in: path, required: true, schema: { type: string } }
 *   get:
 *     summary: 공개 글의 승인된 댓글 조회
 *     tags: [Blog]
 *     security: []
 *     parameters:
 *       - { name: before, in: query, schema: { type: integer } }
 *     responses:
 *       '200':
 *         description: 설정한 개수의 최근 댓글(기본 20개) 및 다음 목록 커서
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data, next]
 *               properties:
 *                 success: { type: boolean }
 *                 next: { type: integer, nullable: true }
 *                 data:
 *                   type: array
 *                   maxItems: 50
 *                   items: { $ref: '#/components/schemas/PublicComment' }
 *       '404':
 *         description: 비공개 글 또는 댓글 사용 중지
 *   post:
 *     summary: 승인 대기 댓글 작성
 *     tags: [Blog]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [author, body]
 *             properties:
 *               author: { type: string, minLength: 1, maxLength: 40 }
 *               body: { type: string, minLength: 1, maxLength: 1500 }
 *     responses:
 *       '201':
 *         description: 승인 대기 중
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Success' }
 *       '404':
 *         description: 비공개 글 또는 댓글 사용 중지
 */
const unavailable = res => notFound(res, '댓글을 사용할 수 없는 글입니다.');
router.get('/posts/:slug/comments', preventContentCaching, async (req, res) => {
    if (!isValidSlug(req.params.slug)) return unavailable(res);
    const { enabled, limit } = await Comments.commentSettings();
    if (!enabled) return unavailable(res);
    const rows = await Comments.publicList(req.params.slug, Comments.cursor(req.query), limit);
    return rows ? res.json(Comments.page(rows, limit)) : unavailable(res);
});

router.post('/posts/:slug/comments', preventContentCaching, commentLimiter, async (req, res) => {
    if (!isValidSlug(req.params.slug) || !(await Comments.commentSettings()).enabled) return unavailable(res);
    const input = Comments.commentInput(req.body);
    if (!input) return badRequest(res, '이름은 1~40자, 댓글은 1~1,500자로 입력해 주세요.');
    if (!await Comments.submit(req.params.slug, input)) return unavailable(res);
    res.status(201).json({ success: true, message: '관리자가 승인하면 댓글이 공개됩니다.' });
});

module.exports = router;
export {};
