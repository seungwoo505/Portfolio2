const express = require('express');
const { authenticateToken, requirePermission, logActivity } = require('../../middleware/auth');
const { sendBadRequest, sendNotFound } = require('../../utils/api-response');
const Comments = require('../../models/blog-comments');
const router = express.Router();

/**
 * @swagger
 * /admin/comments:
 *   get:
 *     summary: 게시 권한으로 상태별 댓글 조회
 *     tags: [Admin - Blog]
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - { name: status, in: query, schema: { type: string, enum: [pending, approved, hidden] } }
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
 *                   items: { $ref: '#/components/schemas/AdminComment' }
 * /admin/comments/{id}:
 *   parameters:
 *     - { name: id, in: path, required: true, schema: { type: integer } }
 *   put:
 *     summary: 댓글 승인 또는 숨김
 *     tags: [Admin - Blog]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [status]
 *             properties:
 *               status: { type: string, enum: [approved, hidden] }
 *     responses:
 *       '200':
 *         description: 댓글 상태 변경 완료
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Success' }
 *   delete:
 *     summary: 댓글 영구 삭제
 *     tags: [Admin - Blog]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       '200':
 *         description: 댓글 삭제 완료
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Success' }
 */
router.use('/comments', authenticateToken, requirePermission('blog.publish'), (_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
});
router.get('/comments', async (req, res) => {
    const status = req.query.status ?? 'pending';
    if (!Comments.statuses.includes(status)) return sendBadRequest(res, '댓글 상태를 확인해 주세요.');
    const { limit } = await Comments.commentSettings();
    res.json(Comments.page(await Comments.adminList(status, Comments.cursor(req.query), limit), limit));
});

router.put('/comments/:id', logActivity('moderate_comment'), async (req, res) => {
    const status = req.body?.status;
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1 || !['approved', 'hidden'].includes(status)) {
        return sendBadRequest(res, '댓글 번호와 상태를 확인해 주세요.');
    }
    if (!await Comments.moderate(id, status)) return sendNotFound(res, '댓글을 찾을 수 없습니다.');
    res.json({ success: true, message: '댓글 상태가 변경되었습니다.' });
});

router.delete('/comments/:id', requirePermission('blog.delete'), logActivity('delete_comment'), async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) return sendBadRequest(res, '댓글 번호를 확인해 주세요.');
    if (!await Comments.remove(id)) return sendNotFound(res, '댓글을 찾을 수 없습니다.');
    res.json({ success: true, message: '댓글이 삭제되었습니다.' });
});

module.exports = router;
export {};
