import type { Request, Response, Router } from 'express';

const express = require('express');
const { beginRequestWrite } = require('../../../../middleware/request-timeout');
const { AuthenticationError } = require('../../../../utils/authentication-error');
const {
    AdminUsers,
    buildErrorLog,
    genericLoginFailureMessage,
    getPlainBody,
    hasRequiredStringFields,
    logAuthActivitySafe,
    logger,
    trimStringFields
} = require('../common');

const router: Router = express.Router();

const getErrorMessage = (error: unknown): string => (
    error instanceof Error ? error.message : String(error)
);


/**
 * @swagger
 * /admin/login:
 *   post:
 *     summary: 관리자 로그인
 *     tags:
 *       - Admin - Auth
 *     security: []
 *     description: 사용자명 또는 이메일과 비밀번호로 로그인합니다. 비밀번호는 UTF-8 기준 72바이트 이하여야 합니다. 2단계 인증이 필요한 경우 needsOtp가 true인 401 응답을 받습니다. 같은 로그인 정보에 인증 앱 코드 또는 복구 코드를 추가해 다시 요청하세요.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/LoginRequest'
 *     responses:
 *       '200':
 *         description: 성공
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/LoginResponse'
 *       '400':
 *         description: 필수 값 누락 또는 유효하지 않은 입력
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '401':
 *         description: 추가 인증 필요, 인증 실패 또는 계정 잠김
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '408':
 *         description: 로그인 변경 사항을 커밋하기 전에 요청 시간이 초과됨
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '429':
 *         description: 요청 제한 초과
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '500':
 *         description: 로그인 서비스 처리 실패
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.post('/login', async (req: Request, res: Response) => {
    const isRequestActive = () => !req.aborted && !res.headersSent && !res.writableEnded && !res.destroyed;
    const body = trimStringFields(getPlainBody(req), ['username']);
    const username = body.username;
    const password = body.password;

    try {
        if (!hasRequiredStringFields({ username, password }, ['username', 'password'])) {
            return res.status(400).json({
                success: false,
                message: '사용자명과 비밀번호를 입력해주세요.'
            });
        }

        const result = await AdminUsers.login(
            username,
            password,
            req.ip,
            req.headers['user-agent'],
            { includePermissions: true, otp: body.otp, beginWrite: () => beginRequestWrite(req, res) }
        );

        await logAuthActivitySafe(req, {
            adminId: result.user.id,
            action: 'admin_login',
            details: `${username} 로그인`
        });

        logger.activity('관리자 로그인 성공', {
            username,
            ip: req.ip,
            userAgent: req.headers['user-agent'],
            loginTime: new Date().toISOString()
        }, result.user);

        logger.incrementCounter('loginSuccess');

        if (!isRequestActive()) return;
        res.json({
            success: true,
            message: '로그인되었습니다.',
            data: result
        });
    } catch (error) {
        if (!isRequestActive()) return;
        if (!(error instanceof AuthenticationError)) {
            logger.error('관리자 로그인 처리 오류', buildErrorLog(error, req));
            return res.status(500).json({ success: false, message: '로그인 처리 중 오류가 발생했습니다.' });
        }
        if (error.needsOtp) {
            res.locals.needsOtp = true;
            return res.status(401).json({ success: false, needsOtp: true, message: error.message });
        }
        await logAuthActivitySafe(req, {
            action: 'admin_login_failed',
            details: `${username || 'unknown'} 로그인 실패`
        });

        logger.activity('관리자 로그인 실패', {
            username,
            ip: req.ip,
            userAgent: req.headers['user-agent'],
            error: getErrorMessage(error),
            attemptTime: new Date().toISOString()
        });

        logger.warn('관리자 로그인 실패', buildErrorLog(error, req, {
            username
        }));

        if (!isRequestActive()) return;
        if (error.invalidOtp) {
            return res.status(401).json({ success: false, needsOtp: true, message: error.message });
        }
        res.status(401).json({
            success: false,
            message: genericLoginFailureMessage
        });
    }
});

module.exports = router;
