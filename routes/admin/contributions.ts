import type { NextFunction, Request, Response } from 'express';

const router = require('express').Router();
const Contributions = require('../../models/contributions');
const { authenticateToken, requirePermission, logActivity } = require('../../middleware/auth');
const { sendBadRequest, sendConflict, sendCreated, sendNotFound, sendSuccess } = require('../../utils/api-response');
const { parsePositiveIntegerParam } = require('../../utils/route-params');
const { readPayload } = require('./contributions/payload');
const { readShowcase } = require('../../utils/contribution-showcase');

/**
 * @swagger
 * /admin/contributions:
 *   get:
 *     summary: 오픈소스 기여 관리 목록 조회
 *     tags: [Admin - Contributions]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       '200': { $ref: '#/components/responses/ContributionList' }
 *       '401': { $ref: '#/components/responses/ContributionError' }
 *       '403': { $ref: '#/components/responses/ContributionError' }
 *   post:
 *     summary: 오픈소스 기여 등록
 *     tags: [Admin - Contributions]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ContributionCreate' }
 *     responses:
 *       '201': { $ref: '#/components/responses/ContributionSaved' }
 *       '400': { $ref: '#/components/responses/ContributionError' }
 *       '401': { $ref: '#/components/responses/ContributionError' }
 *       '403': { $ref: '#/components/responses/ContributionError' }
 *       '409': { $ref: '#/components/responses/ContributionError' }
 * /admin/contributions/showcase:
 *   put:
 *     summary: 홈 대표 PR 순서와 전체 PR 링크 설정
 *     tags: [Admin - Contributions]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ContributionShowcase' }
 *     responses:
 *       '200': { $ref: '#/components/responses/ContributionShowcaseSaved' }
 *       '400': { $ref: '#/components/responses/ContributionError' }
 *       '401': { $ref: '#/components/responses/ContributionError' }
 *       '403': { $ref: '#/components/responses/ContributionError' }
 *       '409': { $ref: '#/components/responses/ContributionError' }
 * /admin/contributions/{id}:
 *   parameters:
 *     - { in: path, name: id, required: true, schema: { type: integer, minimum: 1 } }
 *   put:
 *     summary: 오픈소스 기여 일부 수정
 *     tags: [Admin - Contributions]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ContributionInput' }
 *     responses:
 *       '200': { $ref: '#/components/responses/ContributionSaved' }
 *       '400': { $ref: '#/components/responses/ContributionError' }
 *       '401': { $ref: '#/components/responses/ContributionError' }
 *       '403': { $ref: '#/components/responses/ContributionError' }
 *       '404': { $ref: '#/components/responses/ContributionError' }
 *       '409': { $ref: '#/components/responses/ContributionError' }
 *   delete:
 *     summary: 오픈소스 기여 삭제
 *     tags: [Admin - Contributions]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       '200':
 *         description: 삭제 성공
 *         content:
 *           application/json:
 *             schema: { $ref: '#/components/schemas/Success' }
 *       '400': { $ref: '#/components/responses/ContributionError' }
 *       '401': { $ref: '#/components/responses/ContributionError' }
 *       '403': { $ref: '#/components/responses/ContributionError' }
 *       '404': { $ref: '#/components/responses/ContributionError' }
 */
router.get('/contributions', authenticateToken, requirePermission('contributions.read'), async (_req, res) => {
    const [items, saved] = await Promise.all([Contributions.getAll(), Contributions.getShowcase()]);
    const showcase = saved && {
        ...saved, featured_ids: saved.featured_ids.filter(id => items.some(item => item.id === id))
    };
    return sendSuccess(res, items, { showcase });
});

router.put('/contributions/showcase', authenticateToken, requirePermission('contributions.update'),
    logActivity('update_contribution_showcase'), async (req, res) => {
        const { data, error } = readShowcase(req.body);
        if (error) return sendBadRequest(res, error);
        if (!await Contributions.saveShowcase(data)) {
            return sendConflict(res, '목록에 없는 기여가 있습니다. 새로고침 후 다시 선택해 주세요.');
        }
        return sendSuccess(res, data);
    }
);

router.post('/contributions', authenticateToken, requirePermission('contributions.create'), logActivity('create_contribution'), async (req, res) => {
    const { data, error } = readPayload(req);
    if (error) return sendBadRequest(res, error);
    const created = await Contributions.create(data);
    return sendCreated(res, created);
});

router.put('/contributions/:id', authenticateToken, requirePermission('contributions.update'), logActivity('update_contribution'), async (req, res) => {
    const id = parsePositiveIntegerParam(req.params.id);
    if (!id) return sendBadRequest(res, '유효한 기여 ID가 필요합니다.');
    const { data, error } = readPayload(req, true);
    if (error) return sendBadRequest(res, error);
    const updated = await Contributions.update(id, data);
    if (!updated) return sendNotFound(res, '기여 항목을 찾을 수 없습니다.');
    return sendSuccess(res, updated);
});

router.delete('/contributions/:id', authenticateToken, requirePermission('contributions.delete'), logActivity('delete_contribution'), async (req, res) => {
    const id = parsePositiveIntegerParam(req.params.id);
    if (!id) return sendBadRequest(res, '유효한 기여 ID가 필요합니다.');
    if (!await Contributions.remove(id)) return sendNotFound(res, '기여 항목을 찾을 수 없습니다.');
    return sendSuccess(res, undefined, { message: '기여 항목을 삭제했습니다.' });
});

router.use((error, _req: Request, res: Response, next: NextFunction) => {
    if (error.code === 'ER_DUP_ENTRY') return sendConflict(res, '이미 등록된 PR 주소입니다.');
    next(error);
});

module.exports = router;
