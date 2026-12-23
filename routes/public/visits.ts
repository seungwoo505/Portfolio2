import { Router } from 'express';
import { buildVisit } from '../../utils/visitor-analytics';
import { recordVisit } from '../../models/visitor-stats';

const { sendForbidden, sendServerError } = require('../../utils/api-response');
const logger = require('../../log');
const router = Router();

/**
 * @swagger
 * /public/visits:
 *   post:
 *     summary: 공개 페이지 방문을 기록한다
 *     description: 허용된 사이트의 JSON 요청만 처리한다. 중복 이벤트와 집계 제외 대상에도 같은 응답을 보낸다.
 *     tags: [Visits]
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [path, visitorId, eventId]
 *             properties:
 *               path: { type: string, example: /projects }
 *               visitorId: { type: string, format: uuid }
 *               eventId: { type: string, format: uuid }
 *               referrer: { type: string, description: 유입 사이트 호스트 이름 }
 *     responses:
 *       '204': { description: 처리 완료 }
 *       '403': { description: 허용되지 않은 출처 또는 요청 형식 }
 *       '429': { description: 요청 한도 초과 }
 *       '500': { description: 기록 실패 }
 */
router.post('/visits', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const origin = req.get('Origin');
    if (!origin || origin !== res.get('Access-Control-Allow-Origin') || !req.is('application/json')) {
        return sendForbidden(res, '허용되지 않은 방문 기록 요청입니다.');
    }
    try {
        if (!req.headers.authorization && !req.admin && !req.get('Sec-Purpose')?.includes('prefetch')) {
            const visit = buildVisit(req.body, req.ip, req.get('User-Agent'), origin);
            if (visit) await recordVisit(visit);
        }
        res.status(204).end();
    } catch {
        logger.error('방문 기록 저장 실패');
        sendServerError(res, '방문 기록을 저장할 수 없습니다.');
    }
});

module.exports = router;
