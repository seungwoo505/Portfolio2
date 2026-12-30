import { revision } from '../../models/site-settings/concurrency';
import { editorDefaults } from '../../utils/editor-settings';
import { imageSettings } from '../../utils/upload/content';
import { prepareContent, mediaFailure } from './uploads/managed';
const express = require('express');
const router = express.Router();
const SiteSettings = require('../../models/site-settings');
const CacheUtils = require('../../utils/cache');
const { getPlainBody } = require('../../utils/request-body');
const { authenticateToken, requirePermission, logActivity } = require('../../middleware/auth');
const { normalizeSettingsPayload } = require('./settings/validation');


/**
 * @swagger
 * /admin/settings:
 *   get:
 *     summary: 사이트 설정 전체 조회
 *     tags:
 *       - Admin - Settings
 *     security:
 *       - bearerAuth: []
 *     description: '필요 권한: settings.read. 비공개 설정이 포함되어 캐시할 수 없습니다.'
 *     parameters:
 *       - in: query
 *         name: defaults
 *         description: 1이면 편집기에 필요한 기본값과 서버 제한을 함께 조회합니다.
 *         schema: { type: integer, enum: [1] }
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
 *                 defaults:
 *                   type: object
 *                   properties:
 *                     providerConfigured: { type: boolean }
 *                     mail_settings:
 *                       type: object
 *                       properties:
 *                         enabled: { type: boolean }
 *                         visitorEnabled: { type: boolean }
 *                         ownerEnabled: { type: boolean }
 *                     ai_settings: { type: object }
 *                     keywordCeiling: { type: integer }
 *                     uploadCeiling: { type: integer }
 *                     upload_max_mib: { type: integer }
 *                 data:
 *                   type: object
 *                   additionalProperties:
 *                     type: object
 *                     properties:
 *                       value: {}
 *                       type:
 *                         type: string
 *                       is_public:
 *                         type: integer
 *                         enum: [0, 1, null]
 *                         nullable: true
 *                         description: mysql2가 반환한 DB BOOLEAN 값으로 0, 1 또는 null입니다.
 *                       description:
 *                         type: string
 *                         nullable: true
 *                       updated_at:
 *                         type: string
 *                         description: DB 날짜 문자열(YYYY-MM-DD HH:mm:ss)
 *                         example: '2026-10-15 12:00:00'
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
 *     summary: 사이트 설정 일괄 저장
 *     tags:
 *       - Admin - Settings
 *     security:
 *       - bearerAuth: []
 *     description: >-
 *       필요 권한: settings.update. 모든 설정을 하나의 트랜잭션으로 저장합니다. 각 키는 공백 제거 후 1~120자이며 value가 필수입니다. 기존 number/boolean
 *       타입을 생략해도 해당 타입으로 검증합니다.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               settings:
 *                 type: object
 *                 additionalProperties:
 *                   type: object
 *                   properties:
 *                     revision:
 *                       type: string
 *                       nullable: true
 *                       description: 읽었을 때의 설정 버전. 새 설정이면 null이고 충돌 시 409를 반환합니다.
 *                     base:
 *                       type: object
 *                       description: page_content의 변경 전 문구. 같은 항목의 동시 변경은 409로 거절합니다.
 *                     value:
 *                       description: 저장할 JSON 값. null도 허용합니다.
 *                     type:
 *                       type: string
 *                       enum:
 *                         - string
 *                         - number
 *                         - boolean
 *                         - json
 *                       description: 생략하면 기존 타입을 보존하고 신규 키는 string을 사용합니다.
 *                     is_public:
 *                       oneOf:
 *                         - type: boolean
 *                         - type: integer
 *                           enum:
 *                             - 0
 *                             - 1
 *                         - type: string
 *                           enum:
 *                             - 'true'
 *                             - 'false'
 *                             - '1'
 *                             - '0'
 *                             - 'yes'
 *                             - 'no'
 *                             - 'on'
 *                             - 'off'
 *                       description: 생략하면 기존 공개 여부를 보존하고 신규 키는 false입니다.
 *                     description:
 *                       type: string
 *                       nullable: true
 *                       description: 생략하면 기존 설명을 보존하고 null이면 삭제합니다.
 *                   required:
 *                     - value
 *                 example:
 *                   site_title:
 *                     value: Portfolio
 *                   page_content:
 *                     value: { homeProjectsTitle: 대표 작업 }
 *                     type: json
 *                     is_public: true
 *                   upload_max_mib:
 *                     value: 10
 *                     type: number
 *                     is_public: false
 *             required:
 *               - settings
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
 *                     revisions:
 *                       type: object
 *                       description: 이번에 저장한 설정 키별 최신 버전
 *                       additionalProperties: { type: string, nullable: true }
 *                     page_content:
 *                       type: object
 *                       description: 페이지 문구를 저장한 경우 다른 탭의 수정도 반영된 결과
 *                       additionalProperties: { type: string }
 *                     images:
 *                       type: object
 *                       additionalProperties: { type: string, nullable: true }
 *       '409':
 *         description: 다른 사용자가 동일한 항목을 먼저 변경함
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
router.get('/settings', authenticateToken, requirePermission('settings.read'), async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    try {
        const settings = await SiteSettings.getAllSettings();

        res.json({
            success: true,
            ...(req.query.defaults === '1' && { defaults: editorDefaults }),
            data: settings
        });
    } catch (error) {
        res.status(500).json({
            success: false,
            message: '설정을 가져오는데 실패했습니다.'
        });
    }
});

router.put('/settings',
    authenticateToken,
    requirePermission('settings.update'),
    logActivity('update_settings'),
    async (req, res) => {
        try {
            const { settings } = getPlainBody(req);
            const normalized = normalizeSettingsPayload(settings);
            if (normalized.error) {
                return res.status(400).json({
                    success: false,
                    message: normalized.error
                });
            }

            const saved = await prepareContent(req, res, 'settings', normalized.settings);
            if (!saved) return;
            const rows = await SiteSettings.setMany(saved);
            const keys = Object.keys(saved);
            const revisions = Object.fromEntries((rows ?? []).map((row, index) => [keys[index], revision(row)]));
            const copy = rows?.find(row => row.setting_key === 'page_content');
            await CacheUtils.invalidateResources('settings', ...(saved.display_options ? ['blog', 'projects'] : []));

            res.json({
                success: true,
                message: '설정이 업데이트되었습니다.',
                data: {
                    revisions,
                    ...(copy && { page_content: JSON.parse(copy.setting_value) }),
                    images: Object.fromEntries(imageSettings.filter(key => saved[key]).map(key => [key, saved[key].value]))
                }
            });
        } catch (error) {
            if (mediaFailure(res, error)) return;
            if (error.code === 'SETTING_CONFLICT') {
                return res.status(409).json({ success: false, message: error.message });
            }
            if (error.code === 'INVALID_SETTING_VALUE') {
                return res.status(400).json({ success: false, message: error.message });
            }
            res.status(500).json({
                success: false,
                message: '설정 업데이트에 실패했습니다.'
            });
        }
    }
);

module.exports = router;
export {};
