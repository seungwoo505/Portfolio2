import { imageInputLimit } from '../../../utils/upload/content';
import { prepareContent, mediaFailure } from '../uploads/managed';
import { validateTextFields } from '../../../utils/write-validation';

const express = require('express');
const { logger, buildErrorLog } = require('../common');
const PersonalInfo = require('../../../models/personal-info');
const CacheUtils = require('../../../utils/cache');
const { getPlainBody } = require('../../../utils/request-body');
const { authenticateToken, requirePermission, logActivity } = require('../../../middleware/auth');

const router = express.Router();

/**
 * @swagger
 * /admin/personal-info:
 *   get:
 *     summary: 포트폴리오 개인 정보 조회
 *     tags:
 *       - Admin - Profile
 *     security:
 *       - bearerAuth: []
 *     description: '필요 권한: personal_info.read.'
 *     responses:
 *       '200':
 *         description: 성공
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                 data:
 *                   type: object
 *                   properties:
 *                     name:
 *                       type: string
 *                       nullable: true
 *                     full_name:
 *                       type: string
 *                       nullable: true
 *                     title:
 *                       type: string
 *                       nullable: true
 *                     bio:
 *                       type: string
 *                       nullable: true
 *                     about:
 *                       type: string
 *                       nullable: true
 *                     email:
 *                       type: string
 *                       nullable: true
 *                     phone:
 *                       type: string
 *                       nullable: true
 *                     location:
 *                       type: string
 *                       nullable: true
 *                     avatar_url:
 *                       type: string
 *                       nullable: true
 *                     profile_image:
 *                       type: string
 *                       nullable: true
 *                     resume_url:
 *                       type: string
 *                       nullable: true
 *                     github_url:
 *                       type: string
 *                       nullable: true
 *                     linkedin_url:
 *                       type: string
 *                       nullable: true
 *                     twitter_url:
 *                       type: string
 *                       nullable: true
 *                     instagram_url:
 *                       type: string
 *                       nullable: true
 *                   nullable: true
 *                   additionalProperties: true
 *       '401':
 *         description: 인증 토큰이 없거나 유효하지 않음
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '403':
 *         description: 필요한 권한 또는 역할 없음
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '500':
 *         description: 서버 오류
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *   put:
 *     summary: 포트폴리오 개인 정보 일부 수정
 *     tags:
 *       - Admin - Profile
 *     security:
 *       - bearerAuth: []
 *     description: >-
 *       필요 권한: personal_info.update. 생략한 필드는 보존합니다. name과 full_name은 서로의 별칭이며 profile_image는 avatar_url의 별칭입니다.
 *       기존 레코드가 없으면 생성합니다.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               name:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 150
 *               full_name:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 150
 *               title:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 200
 *               bio:
 *                 type: string
 *                 nullable: true
 *               about:
 *                 type: string
 *                 nullable: true
 *               email:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 255
 *               phone:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 50
 *               location:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 255
 *               avatar_url:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 500
 *               profile_image:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 500
 *               resume_url:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 500
 *               github_url:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 500
 *               linkedin_url:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 500
 *               twitter_url:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 500
 *               instagram_url:
 *                 type: string
 *                 nullable: true
 *                 maxLength: 500
 *             minProperties: 1
 *     responses:
 *       '200':
 *         description: 성공
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                 data:
 *                   type: object
 *                   properties:
 *                     name:
 *                       type: string
 *                       nullable: true
 *                     full_name:
 *                       type: string
 *                       nullable: true
 *                     title:
 *                       type: string
 *                       nullable: true
 *                     bio:
 *                       type: string
 *                       nullable: true
 *                     about:
 *                       type: string
 *                       nullable: true
 *                     email:
 *                       type: string
 *                       nullable: true
 *                     phone:
 *                       type: string
 *                       nullable: true
 *                     location:
 *                       type: string
 *                       nullable: true
 *                     avatar_url:
 *                       type: string
 *                       nullable: true
 *                     profile_image:
 *                       type: string
 *                       nullable: true
 *                     resume_url:
 *                       type: string
 *                       nullable: true
 *                     github_url:
 *                       type: string
 *                       nullable: true
 *                     linkedin_url:
 *                       type: string
 *                       nullable: true
 *                     twitter_url:
 *                       type: string
 *                       nullable: true
 *                     instagram_url:
 *                       type: string
 *                       nullable: true
 *                   additionalProperties: true
 *       '400':
 *         description: 필수 값 누락 또는 유효하지 않은 입력
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '401':
 *         description: 인증 토큰이 없거나 유효하지 않음
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '403':
 *         description: 필요한 권한 또는 역할 없음
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '500':
 *         description: 서버 오류
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/personal-info',
    authenticateToken,
    requirePermission('personal_info.read'),
    async (req, res) => {
        try {
            const profile = await PersonalInfo.get();
            res.json({ success: true, data: profile });
        } catch (error) {
            logger.error('개인 정보 조회 실패', buildErrorLog(error, req));
            res.status(500).json({
                success: false,
                message: '개인 정보를 가져오는데 실패했습니다.'
            });
        }
    }
);

router.put('/personal-info',
    authenticateToken,
    requirePermission('personal_info.update'),
    logActivity('update_personal_info'),
    async (req, res) => {
        try {
            const body = getPlainBody(req);

            if (Object.keys(body).length === 0) {
                return res.status(400).json({
                    success: false,
                    message: '수정할 개인 정보가 필요합니다.'
                });
            }

            if (['email', 'phone', 'github_url', 'linkedin_url', 'twitter_url', 'instagram_url'].some(key => Object.hasOwn(body, key))) {
                return res.status(400).json({ success: false, message: '연락처와 소셜 링크는 사이트 설정에서 수정해 주세요.' });
            }
            const error = validateTextFields(body, {
                name: 150, full_name: 150, title: 200, bio: 'text', about: 'longtext',
                location: 255, profile_image: imageInputLimit(body.profile_image, 500),
                avatar_url: imageInputLimit(body.avatar_url, 500),
                resume_url: 500
            });
            if (error) return res.status(400).json({ success: false, message: error });

            const saved = await prepareContent(req, res, 'profile', body);
            if (!saved) return;
            const profile = await PersonalInfo.update(saved);
            CacheUtils.invalidateResources('personal_info');
            res.json({
                success: true,
                message: '개인 정보가 업데이트되었습니다.',
                data: profile
            });
        } catch (error) {
            if (mediaFailure(res, error)) return;
            logger.error('개인 정보 수정 실패', buildErrorLog(error, req));
            res.status(500).json({
                success: false,
                message: '개인 정보 수정에 실패했습니다.'
            });
        }
    }
);

module.exports = router;
export {};
