import type { Request, Response } from 'express';

const router = require('express').Router();
const Contributions = require('../../models/contributions');
const { cacheKey, cached, fail, ok } = require('./common');

/**
 * @swagger
 * /public/contributions:
 *   get:
 *     summary: 최근 등록 순으로 오픈소스 기여 목록 조회
 *     tags: [Contributions]
 *     security: []
 *     responses:
 *       '200': { $ref: '#/components/responses/ContributionList' }
 *       '500': { $ref: '#/components/responses/ContributionError' }
 */
router.get('/contributions', async (req: Request, res: Response) => {
    try {
        return ok(res, await cached(cacheKey('contributions'), Contributions.getAll));
    } catch (error) {
        return fail(res, error, req, '오픈소스 기여 목록을 불러오지 못했습니다.');
    }
});

module.exports = router;
