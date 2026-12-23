import { Router, type RequestHandler } from 'express';
import { analyticsFilter } from '../../utils/visitor-analytics';
import { getAnalytics, getVisitorIps } from '../../models/visitor-stats';

const { authenticateToken, requirePermission, requireRole } = require('../../middleware/auth');
const { sendSuccess, sendBadRequest, sendServerError } = require('../../utils/api-response');
const logger = require('../../log');
const router = Router();

const noStore: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
};

/**
 * @swagger
 * components:
 *   parameters:
 *     VisitPeriod:
 *       name: period
 *       in: query
 *       schema: { type: string, enum: [today, yesterday, 7d, 30d, all, custom], default: 7d }
 *     VisitFrom:
 *       name: from
 *       in: query
 *       description: 직접 지정 시작일 (한국 시간)
 *       schema: { type: string, format: date }
 *     VisitTo:
 *       name: to
 *       in: query
 *       description: 직접 지정 종료일 (해당 날짜 포함)
 *       schema: { type: string, format: date }
 *     VisitCountry:
 *       name: country
 *       in: query
 *       description: 국가 코드 (미확인은 ZZ)
 *       schema: { type: string, pattern: '^[A-Z]{2}$' }
 *   schemas:
 *     VisitCounts:
 *       type: object
 *       required: [views, visitors]
 *       properties:
 *         views: { type: integer }
 *         visitors: { type: integer }
 *     VisitGroups:
 *       type: array
 *       items:
 *         allOf:
 *           - $ref: '#/components/schemas/VisitCounts'
 *           - type: object
 *             required: [key]
 *             properties:
 *               key: { type: string }
 * /admin/analytics:
 *   get:
 *     summary: 방문자 및 조회수 통계 (dashboard.read)
 *     tags: ['Admin - Dashboard']
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - $ref: '#/components/parameters/VisitPeriod'
 *       - $ref: '#/components/parameters/VisitFrom'
 *       - $ref: '#/components/parameters/VisitTo'
 *       - $ref: '#/components/parameters/VisitCountry'
 *     responses:
 *       '200':
 *         description: 한국 시간 기준 집계. 국가 비교 목록은 선택 기간의 모든 국가를 포함한다.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     today: { type: string, format: date }
 *                     from: { type: string, format: date, nullable: true }
 *                     to: { type: string, format: date }
 *                     country: { type: string }
 *                     todayStats: { $ref: '#/components/schemas/VisitCounts' }
 *                     total: { $ref: '#/components/schemas/VisitCounts' }
 *                     selected: { $ref: '#/components/schemas/VisitCounts' }
 *                     daily: { $ref: '#/components/schemas/VisitGroups' }
 *                     countries: { $ref: '#/components/schemas/VisitGroups' }
 *                     pages: { $ref: '#/components/schemas/VisitGroups' }
 *                     sources: { $ref: '#/components/schemas/VisitGroups' }
 *                     devices: { $ref: '#/components/schemas/VisitGroups' }
 *       '400': { description: 잘못된 조회 조건 }
 *       '401': { description: 로그인 필요 }
 *       '403': { description: 권한 부족 }
 *       '500': { description: 통계 조회 실패 }
 * /admin/analytics/ips:
 *   get:
 *     summary: 최근 30일 동안 보관 중인 IP별 통계 (최고 관리자 전용)
 *     tags: ['Admin - Dashboard']
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - $ref: '#/components/parameters/VisitPeriod'
 *       - $ref: '#/components/parameters/VisitFrom'
 *       - $ref: '#/components/parameters/VisitTo'
 *       - $ref: '#/components/parameters/VisitCountry'
 *       - { name: page, in: query, schema: { type: integer, minimum: 1, default: 1 } }
 *     responses:
 *       '200':
 *         description: IP와 국가별로 집계한 결과를 20개씩 반환한다.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     page: { type: integer }
 *                     hasNext: { type: boolean }
 *                     rows:
 *                       type: array
 *                       items:
 *                         allOf:
 *                           - $ref: '#/components/schemas/VisitCounts'
 *                           - type: object
 *                             properties:
 *                               ip: { type: string }
 *                               country: { type: string }
 *                               lastSeen: { type: string, format: date-time }
 *       '400': { description: 잘못된 조회 조건 }
 *       '401': { description: 로그인 필요 }
 *       '403': { description: 최고 관리자만 조회 가능 }
 *       '500': { description: IP 조회 실패 }
 */
router.get('/analytics', noStore, authenticateToken, requirePermission('dashboard.read'), async (req, res) => {
    const filter = analyticsFilter(req.query);
    if (!filter) return sendBadRequest(res, '조회 기간과 국가를 확인해 주세요.');
    try {
        sendSuccess(res, await getAnalytics(filter));
    } catch {
        logger.error('방문 통계 조회 실패');
        sendServerError(res, '방문 통계를 불러올 수 없습니다.');
    }
});

router.get('/analytics/ips', noStore, authenticateToken, requireRole('super_admin'), async (req, res) => {
    const filter = analyticsFilter(req.query);
    const page = req.query.page ?? '1';
    if (!filter || typeof page !== 'string' || !/^[1-9]\d{0,6}$/.test(page)) {
        return sendBadRequest(res, '조회 기간, 국가, 페이지를 확인해 주세요.');
    }
    try {
        sendSuccess(res, await getVisitorIps(filter, Number(page)));
    } catch {
        logger.error('접속 IP 통계 조회 실패');
        sendServerError(res, '접속 IP를 불러올 수 없습니다.');
    }
});

module.exports = router;
