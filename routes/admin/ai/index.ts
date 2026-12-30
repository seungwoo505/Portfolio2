import type { Router } from 'express';

const express = require('express');
const { authenticateToken, requirePermission, configuredService, logAiError, sendAiError } = require('./common');
const keywordsRoutes = require('./keywords');
const summarizeRoutes = require('./summarize');

const router: Router = express.Router();

/**
 * @swagger
 * /admin/ai/options:
 *   get:
 *     tags: [Admin - AI]
 *     summary: 작성기에 적용되는 자동 요약 설정 조회
 *     description: blog.create 권한으로 길이와 외부 연동 설정 여부만 확인합니다.
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       '200':
 *         description: 현재 자동 요약 설정
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data]
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   required: [summaryLength, providerConfigured]
 *                   properties:
 *                     summaryLength: { type: integer, minimum: 30, maximum: 500 }
 *                     providerConfigured: { type: boolean }
 *       '401': { description: 인증 필요 }
 *       '403': { description: 권한 없음 }
 *       '500': { description: 설정 조회 실패 }
 */
router.get('/ai/options', authenticateToken, requirePermission('blog.create'), async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
        const { settings, provider } = await configuredService();
        res.json({ success: true, data: { summaryLength: settings.summaryLength, providerConfigured: Boolean(provider) } });
    } catch (error) {
        logAiError(error, req, '작성기 설정 조회 실패');
        sendAiError(res, error, '자동 요약 설정을 읽을 수 없습니다.');
    }
});

router.use(summarizeRoutes);
router.use(keywordsRoutes);

module.exports = router;
