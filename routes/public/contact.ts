import { mailSettings } from '../../utils/editor-settings';
import type { Request, Response, Router } from 'express';

const express = require('express');
const ContactMessages = require('../../models/contact-messages');
const SiteSettings = require('../../models/site-settings');
const { beginRequestWrite } = require('../../middleware/request-timeout');
const {
    sendConflict,
    sendCreated,
    sendForbidden,
    sendSuccess,
    sendTooManyRequests
} = require('../../utils/api-response');
const {
    badRequest,
    CacheUtils,
    CONTACT_DUPLICATE_TTL_SECONDS,
    CONTACT_FIELD_LABELS,
    CONTACT_RECENT_IP_MAX,
    CONTACT_RECENT_WINDOW_HOURS,
    fail,
    getContactDuplicateKey,
    isContactEmail,
    notifyContact,
    normalizeContactField,
    validateContactLength
} = require('./common');

const router: Router = express.Router();

async function contactNotice(key: 'contactDuplicate' | 'contactRateLimit') {
    const fallback = key === 'contactDuplicate' ? '같은 문의가 이미 접수되었습니다.' : '문의 요청이 너무 많습니다. 잠시 후 다시 시도해주세요.';
    try {
        const settings = await SiteSettings.getPublicSettings();
        const notice = settings.page_content?.[key];
        return typeof notice === 'string' && notice.trim() ? notice.trim() : fallback;
    } catch {
        return fallback;
    }
}

const isContactFormEnabled = async (): Promise<boolean> => {
    const enabled = await SiteSettings.getValue('enable_contact_form')
        ?? await SiteSettings.getValue('contact_enabled');
    return enabled !== false;
};

/**
 * @swagger
 * /public/contact/status:
 *   get:
 *     summary: 현재 문의 접수 가능 여부 조회
 *     tags:
 *       - Contact
 *     security: []
 *     responses:
 *       '200':
 *         description: 현재 문의 접수 설정
 *         headers:
 *           Cache-Control:
 *             schema:
 *               type: string
 *               example: no-store
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/Success'
 *                 - type: object
 *                   required: [data]
 *                   properties:
 *                     data:
 *                       type: object
 *                       required: [enabled]
 *                       properties:
 *                         enabled:
 *                           type: boolean
 *                         emailCopy:
 *                           type: boolean
 *                           description: 문의 사본 메일 발송이 설정되고 접수가 가능한 경우에만 true입니다.
 *       '408':
 *         description: 요청 처리 시간 초과
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '429':
 *         description: 공개 API 요청 횟수 제한 초과
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '500':
 *         description: 문의 접수 설정 조회 실패
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/contact/status', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
        const enabled = await isContactFormEnabled();
        const copy = enabled && req.app.locals.contactTransport && mailSettings(await SiteSettings.getValue('mail_settings'));
        return sendSuccess(res, copy?.visitorEnabled ? { enabled, emailCopy: true } : { enabled });
    } catch (error) {
        return fail(res, error, req, '문의 접수 설정을 확인하지 못했습니다.');
    }
});

/**
 * @swagger
 * /public/contact:
 *   post:
 *     summary: 문의 메시지 접수
 *     tags:
 *       - Contact
 *     security: []
 *     description: 각 문자열의 앞뒤 공백을 제거하며 이메일은 소문자로 저장합니다. 같은 클라이언트의 중복 문의와 IP별 최근 접수 건수를 제한합니다.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 minLength: 1
 *                 maxLength: 120
 *                 example: 홍길동
 *               email:
 *                 type: string
 *                 format: email
 *                 minLength: 1
 *                 maxLength: 255
 *                 example: hello@example.com
 *               subject:
 *                 type: string
 *                 maxLength: 255
 *                 example: 협업 문의
 *               message:
 *                 type: string
 *                 minLength: 1
 *                 maxLength: 5000
 *                 example: 프로젝트 협업을 제안드립니다.
 *             required:
 *               - name
 *               - email
 *               - message
 *     responses:
 *       '201':
 *         description: 문의 접수 성공
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/Success'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: object
 *                       properties:
 *                         id:
 *                           type: integer
 *                       required:
 *                         - id
 *                     message:
 *                       type: string
 *                       example: 메시지가 성공적으로 전송되었습니다.
 *                   required:
 *                     - success
 *                     - data
 *       '400':
 *         description: 요청 값 또는 형식이 올바르지 않음
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '403':
 *         description: 사이트 설정에서 문의 접수가 비활성화됨
 *         headers:
 *           Cache-Control:
 *             schema:
 *               type: string
 *               example: no-store
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/ErrorResponse'
 *                 - type: object
 *                   required: [code]
 *                   properties:
 *                     code:
 *                       type: string
 *                       enum: [CONTACT_FORM_DISABLED]
 *       '408':
 *         description: 요청 처리 시간 초과
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '409':
 *         description: 같은 이메일, 메시지, 클라이언트의 문의가 중복 접수됨
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '429':
 *         description: 요청 횟수 제한 초과
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '500':
 *         description: 서버 처리 중 오류 발생
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '503':
 *         description: 중복 접수 방지를 보장할 수 없어 일시적으로 요청을 처리할 수 없음
 *         headers:
 *           Cache-Control:
 *             schema:
 *               type: string
 *               example: no-store
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.post('/contact', async (req: Request, res: Response) => {
    const isRequestActive = () => !req.aborted && !res.headersSent && !res.writableEnded && !res.destroyed;
    try {
        for (const field of Object.keys(CONTACT_FIELD_LABELS) as Array<keyof typeof CONTACT_FIELD_LABELS>) {
            const value = req.body?.[field];
            if (value !== undefined && value !== null && typeof value !== 'string') {
                return badRequest(res, `${CONTACT_FIELD_LABELS[field]} 값은 문자열이어야 합니다.`);
            }
        }

        const name = normalizeContactField(req.body?.name);
        const email = normalizeContactField(req.body?.email).toLowerCase();
        const subject = normalizeContactField(req.body?.subject);
        const message = normalizeContactField(req.body?.message);

        if (!name || !email || !message) {
            return badRequest(res, '이름, 이메일, 메시지는 필수입니다.');
        }

        for (const [field, value] of Object.entries({ name, email, subject, message }) as Array<[keyof typeof CONTACT_FIELD_LABELS, string]>) {
            if (!validateContactLength(field, value)) {
                return badRequest(res, `${CONTACT_FIELD_LABELS[field]} 길이가 허용 범위를 초과했습니다.`);
            }
        }

        if (!isContactEmail(email)) {
            return badRequest(res, '올바른 이메일 형식이 아닙니다.');
        }

        const enabled = await isContactFormEnabled();
        if (!isRequestActive()) return;
        if (!enabled) {
            res.setHeader('Cache-Control', 'no-store');
            return sendForbidden(res, '현재 문의 접수가 비활성화되었습니다.', {
                code: 'CONTACT_FORM_DISABLED'
            });
        }

        const duplicateKey = getContactDuplicateKey({ email, message, req });
        const token = await CacheUtils.claim(duplicateKey, CONTACT_DUPLICATE_TTL_SECONDS);
        if (!isRequestActive()) {
            if (token) await CacheUtils.release(duplicateKey, token);
            return;
        }
        if (!token) {
            res.setHeader('Cache-Control', 'no-store');
            return sendConflict(res, await contactNotice('contactDuplicate'), { code: 'CONTACT_DUPLICATE' });
        }

        let id;
        try {
            id = await ContactMessages.createWithRateLimit({
                name,
                email,
                subject: subject || null,
                message,
                ip_address: req.ip,
                user_agent: req.headers['user-agent']
            }, {
                max: CONTACT_RECENT_IP_MAX,
                windowHours: CONTACT_RECENT_WINDOW_HOURS,
                duplicateTtlSeconds: CONTACT_DUPLICATE_TTL_SECONDS,
                isRequestActive,
                beginCommit: () => beginRequestWrite(req, res)
            });
        } catch (error) {
            await CacheUtils.release(duplicateKey, token);
            if (!isRequestActive()) return;
            if (error.code === 'CONTACT_DUPLICATE') {
                res.setHeader('Cache-Control', 'no-store');
                return sendConflict(res, await contactNotice('contactDuplicate'), { code: 'CONTACT_DUPLICATE' });
            }
            if (error.code === 'CONTACT_RATE_LIMIT_EXCEEDED') {
                res.setHeader('Cache-Control', 'no-store');
                return sendTooManyRequests(res, await contactNotice('contactRateLimit'));
            }
            throw error;
        }

        const pending = req.app.locals.pendingContactNotifications;
        const notification = notifyContact(req.app.locals.contactTransport, { id, name, email, subject, message }, SiteSettings);
        pending?.add(notification);
        void notification.finally(() => pending?.delete(notification));
        if (!isRequestActive()) return;
        res.setHeader('Cache-Control', 'no-store');
        return sendCreated(res, { id }, {
            message: '메시지가 성공적으로 전송되었습니다.'
        });
    } catch (error) {
        if (!isRequestActive()) return;
        return fail(res, error, req, '메시지 전송에 실패했습니다.');
    }
});

module.exports = router;
