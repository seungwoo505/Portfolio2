import { Router, type RequestHandler } from 'express';
import { analyticsFilter } from '../../utils/visitor-analytics';
import { getAnalytics, getVisitorIps, getVisitorPages } from '../../models/visitor-stats';

const { authenticateToken, requirePermission, requireRole } = require('../../middleware/auth');
const { sendSuccess, sendBadRequest, sendServerError } = require('../../utils/api-response');
const logger = require('../../log');
const router = Router();

const noStore: RequestHandler = (_req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
};

function pageNumber(value: unknown) {
    if (value === undefined) return 1;
    return typeof value === 'string' && /^[1-9]\d{0,6}$/.test(value) ? Number(value) : null;
}

/**
 * @swagger
 * components:
 *   parameters:
 *     VisitDataset:
 *       name: dataset
 *       in: query
 *       description: 배포 이후 공개 페이지 통계(live) 또는 배포 전 상세 조회 요청(legacy)
 *       schema: { type: string, enum: [live, legacy], default: live }
 *     VisitPeriod:
 *       name: period
 *       in: query
 *       description: 배포 이후 기본 7d, 이전 로그 기본 all. 이전 로그에는 all과 보관 구간 내 custom만 허용한다.
 *       schema: { type: string, enum: [today, yesterday, 7d, 30d, all, custom] }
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
 *     HistoricalCounts:
 *       type: object
 *       required: [requests, uniqueIps]
 *       properties:
 *         requests: { type: integer, description: 성공한 상세 조회 요청 수 }
 *         uniqueIps: { type: integer, description: 중복을 제외한 IP 수 }
 *     SelectedCounts:
 *       oneOf:
 *         - $ref: '#/components/schemas/VisitCounts'
 *         - $ref: '#/components/schemas/HistoricalCounts'
 *     VisitGroups:
 *       type: array
 *       items:
 *         allOf:
 *           - $ref: '#/components/schemas/SelectedCounts'
 *           - type: object
 *             required: [key]
 *             properties:
 *               key: { type: string, nullable: true }
 * /admin/analytics:
 *   get:
 *     summary: 공개 페이지 통계 또는 이전 로그의 조회 요청 통계 (dashboard.read)
 *     tags: ['Admin - Dashboard']
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - $ref: '#/components/parameters/VisitDataset'
 *       - $ref: '#/components/parameters/VisitPeriod'
 *       - $ref: '#/components/parameters/VisitFrom'
 *       - $ref: '#/components/parameters/VisitTo'
 *       - $ref: '#/components/parameters/VisitCountry'
 *     responses:
 *       '200':
 *         description: 한국 시간 기준. 국가 목록은 선택 기간의 모든 국가를 포함한다. 이전 로그에는 오늘·누적·기기·유입 경로가 없다.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     dataset: { type: string, enum: [live, legacy] }
 *                     window:
 *                       type: object
 *                       description: 보관된 로그의 시작 시각 이상, 배포 시각 미만
 *                       properties:
 *                         start: { type: string, format: date-time }
 *                         end: { type: string, format: date-time }
 *                     today: { type: string, format: date }
 *                     from: { type: string, format: date, nullable: true }
 *                     to: { type: string, format: date }
 *                     country: { type: string }
 *                     todayStats: { $ref: '#/components/schemas/VisitCounts' }
 *                     total: { $ref: '#/components/schemas/VisitCounts' }
 *                     selected: { $ref: '#/components/schemas/SelectedCounts' }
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
 *       - $ref: '#/components/parameters/VisitDataset'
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
 *                     dataset: { type: string, enum: [live, legacy] }
 *                     page: { type: integer }
 *                     hasNext: { type: boolean }
 *                     rows:
 *                       type: array
 *                       items:
 *                         allOf:
 *                           - oneOf:
 *                               - $ref: '#/components/schemas/VisitCounts'
 *                               - type: object
 *                                 required: [requests]
 *                                 properties:
 *                                   requests: { type: integer }
 *                           - type: object
 *                             properties:
 *                               recordId: { type: integer, description: 이 목록에서 해당 IP의 페이지를 조회할 기준 행 번호 }
 *                               ip: { type: string }
 *                               country: { type: string, nullable: true }
 *                               lastSeen: { type: string, format: date-time }
 *       '400': { description: 잘못된 조회 조건 }
 *       '401': { description: 로그인 필요 }
 *       '403': { description: 최고 관리자만 조회 가능 }
 *       '500': { description: IP 조회 실패 }
 * /admin/analytics/ips/pages:
 *   get:
 *     summary: 선택한 IP와 국가의 페이지별 또는 시간순 기록 (최고 관리자 전용)
 *     tags: ['Admin - Dashboard']
 *     security: [{ bearerAuth: [] }]
 *     parameters:
 *       - $ref: '#/components/parameters/VisitDataset'
 *       - $ref: '#/components/parameters/VisitPeriod'
 *       - $ref: '#/components/parameters/VisitFrom'
 *       - $ref: '#/components/parameters/VisitTo'
 *       - $ref: '#/components/parameters/VisitCountry'
 *       - { name: recordId, in: query, required: true, schema: { type: integer, minimum: 1, maximum: 2147483647 } }
 *       - { name: order, in: query, schema: { type: string, enum: [pages, timeline], default: pages } }
 *       - { name: page, in: query, schema: { type: integer, minimum: 1, default: 1 } }
 *     responses:
 *       '200':
 *         description: 유효한 IP의 기록만 20건씩 반환한다. 기준 행이 만료되거나 조건이 다르면 목록이 비어 있다.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     dataset: { type: string, enum: [live, legacy] }
 *                     order: { type: string, enum: [pages, timeline] }
 *                     page: { type: integer }
 *                     hasNext: { type: boolean }
 *                     rows:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           path: { type: string }
 *                           title: { type: string, nullable: true, description: 현재 공개된 상세 페이지 제목 }
 *                           available: { type: boolean, description: 공개 페이지로 이동 가능 여부 }
 *                           at: { type: string, format: date-time, description: 페이지별 마지막 시각 또는 개별 기록 시각 }
 *                           count: { type: integer, description: 페이지별 조회수 또는 이전 로그의 조회 요청 수 }
 *                           position: { type: integer, description: 시간순으로 볼 때의 순번 }
 *       '400': { description: 잘못된 조회 조건 }
 *       '401': { description: 로그인 필요 }
 *       '403': { description: 최고 관리자만 조회 가능 }
 *       '500': { description: 페이지 내역 조회 실패 }
 */
router.get('/analytics', noStore, authenticateToken, requirePermission('dashboard.read'), async (req, res) => {
    const filter = analyticsFilter(req.query);
    if (!filter) return sendBadRequest(res, '통계 구분과 조회 기간, 국가를 확인해 주세요.');
    try {
        sendSuccess(res, await getAnalytics(filter));
    } catch {
        logger.error('방문 통계 조회 실패');
        sendServerError(res, '방문 통계를 불러올 수 없습니다.');
    }
});

router.get('/analytics/ips', noStore, authenticateToken, requireRole('super_admin'), async (req, res) => {
    const filter = analyticsFilter(req.query);
    const page = pageNumber(req.query.page);
    if (!filter || !page) {
        return sendBadRequest(res, '통계 구분과 조회 기간, 국가, 페이지를 확인해 주세요.');
    }
    try {
        sendSuccess(res, await getVisitorIps(filter, page));
    } catch {
        logger.error('접속 IP 통계 조회 실패');
        sendServerError(res, '접속 IP를 불러올 수 없습니다.');
    }
});

router.get('/analytics/ips/pages', noStore, authenticateToken, requireRole('super_admin'), async (req, res) => {
    const filter = analyticsFilter(req.query);
    const page = pageNumber(req.query.page);
    const { recordId, order = 'pages' } = req.query;
    if (!filter || !page || typeof recordId !== 'string' || !/^[1-9]\d{0,9}$/.test(recordId)
        || Number(recordId) > 2147483647 || (order !== 'pages' && order !== 'timeline')) {
        return sendBadRequest(res, '기록 번호와 조회 조건을 확인해 주세요.');
    }
    try {
        sendSuccess(res, await getVisitorPages(filter, Number(recordId), order, page));
    } catch {
        logger.error('IP별 페이지 내역 조회 실패');
        sendServerError(res, '페이지 내역을 불러올 수 없습니다.');
    }
});

module.exports = router;
