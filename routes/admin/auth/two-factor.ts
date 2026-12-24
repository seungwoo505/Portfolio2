import type { Request, Response, Router } from 'express';
const express = require('express');
const { beginRequestWrite } = require('../../../middleware/request-timeout');
const { loginLimiter } = require('../../../middleware/rate-limiters');
const { AuthenticationError } = require('../../../utils/authentication-error');
const { AdminUsers, authenticateToken, getPlainBody, logAuthActivitySafe } = require('./common');

const router: Router = express.Router();

/**
 * @swagger
 * /admin/two-factor:
 *   get:
 *     summary: 내 2단계 인증 등록 여부와 남은 복구 코드 수
 *     tags: [Admin - Auth]
 *     security: [{ bearerAuth: [] }]
 *     responses:
 *       '200':
 *         description: 내 계정의 2단계 인증 상태
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data]
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   required: [enabled, remainingCodes]
 *                   properties:
 *                     enabled: { type: boolean }
 *                     remainingCodes: { type: integer, minimum: 0 }
 *   post:
 *     summary: 내 2단계 인증 등록 준비, 취소, 활성화 또는 해제
 *     tags: [Admin - Auth]
 *     security: [{ bearerAuth: [] }]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [action]
 *             properties:
 *               action: { type: string, enum: [setup, cancel, enable, disable] }
 *               password: { type: string, writeOnly: true, description: 등록 준비 취소 이외의 작업에 필수 }
 *               otp: { type: string, writeOnly: true, description: 활성화나 해제 시 필수 }
 *     responses:
 *       '200':
 *         description: 등록 정보 또는 변경 결과. 복구 코드는 활성화 시 한 번만 제공
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [success, data]
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   oneOf:
 *                     - required: [secret, qrCode]
 *                     - required: [cancelled]
 *                     - required: [enabled]
 *                   properties:
 *                     secret: { type: string }
 *                     qrCode: { type: string }
 *                     cancelled: { type: boolean }
 *                     enabled: { type: boolean }
 *                     codes: { type: array, items: { type: string } }
 *       '400':
 *         description: 비밀번호 또는 인증 정보 확인 필요
 */
router.get('/two-factor', authenticateToken, async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, data: await AdminUsers.twoFactorStatus(req.admin.id) });
});

router.post('/two-factor', authenticateToken, loginLimiter, async (req: Request, res: Response) => {
    res.set('Cache-Control', 'no-store');
    const { action, password, otp } = getPlainBody(req);
    if (!['setup', 'cancel', 'enable', 'disable'].includes(action)) {
        return res.status(400).json({ success: false, message: '요청을 확인해 주세요.' });
    }
    try {
        const data = await AdminUsers.changeTwoFactor(req.admin, { action, password, otp }, () => beginRequestWrite(req, res));
        await logAuthActivitySafe(req, {
            adminId: req.admin.id, action: 'two_factor_' + action, details: '내 계정의 2단계 인증 설정 변경'
        });
        if (!res.headersSent) res.json({ success: true, data });
    } catch (error) {
        if (!(error instanceof AuthenticationError)) throw error;
        if (!res.headersSent) res.status(400).json({ success: false, message: error.message });
    }
});

module.exports = router;
