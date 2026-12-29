import type { Request, Response } from 'express';

const router = require('express').Router();
const Contributions = require('../../models/contributions');
const { fail, preventContentCaching } = require('./common');
const { sendSuccess } = require('../../utils/api-response');

/**
 * @swagger
 * /public/contributions:
 *   get:
 *     summary: 홈 대표 기여와 전체 PR 링크 조회 (기본 3개, 최대 20개)
 *     description: 관리자가 지정한 순서로 반환하며, 설정 전에는 최근 등록한 기여를 보여줍니다.
 *     tags: [Contributions]
 *     security: []
 *     responses:
 *       '200': { $ref: '#/components/responses/FeaturedContributions' }
 *       '500': { $ref: '#/components/responses/ContributionError' }
 */
router.get('/contributions', preventContentCaching, async (req: Request, res: Response) => {
    try {
        const saved = await Contributions.getShowcase();
        const items = await Contributions.getFeatured(saved?.featured_ids);
        const showcase = { ...(saved?.limit ? { limit: saved.limit } : {}), pulls_url: saved?.pulls_url ?? '', project_name: saved?.project_name ?? '' };
        return sendSuccess(res, items, { showcase });
    } catch (error) {
        return fail(res, error, req, '오픈소스 기여 목록을 불러오지 못했습니다.');
    }
});

module.exports = router;
