import { readUploadPolicy } from '../../utils/editor-settings';
import { filenamePattern } from '../../utils/upload/content';
import { inspectImage } from '../../utils/upload/image';
import { registerImage, adminPreview } from '../../models/media';
import { mediaFailure } from './uploads/managed';
const express = require('express');
const router = express.Router();
const { logger, buildErrorLog } = require('./common');
const { authenticateToken, requirePermission, logActivity } = require('../../middleware/auth');
const SiteSettings = require('../../models/site-settings');
const { uploadImage } = require('../../utils/upload');
const { deleteUploadedImage } = require('./uploads/images');

/**
 * @swagger
 * /admin/upload/image:
 *   post:
 *     summary: 이미지 업로드
 *     tags:
 *       - Admin - Files
 *     security:
 *       - bearerAuth: []
 *     description: >-
 *       필요 권한: files.create. JPEG, PNG, GIF, WebP 이미지만 허용하며 MIME 타입과 확장자가 일치해야 합니다. 기본 최대 크기 20 MiB이며
 *       관리자 설정에서 조정할 수 있습니다. UPLOAD_MAX_FILE_SIZE를 지정하면 그 값을 초과할 수 없습니다. 원본은 비공개로 보관하며 공개 콘텐츠에서 사용할 때만 표시합니다.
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
 *                     url:
 *                       type: string
 *                       format: uri
 *                     filename:
 *                       type: string
 *                     originalName:
 *                       type: string
 *                     size:
 *                       type: integer
 *                       description: 바이트 크기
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
 *       '413':
 *         description: 허용된 요청 또는 파일 크기 초과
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
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               image:
 *                 type: string
 *                 format: binary
 *             required:
 *               - image
 * /admin/upload/image/{filename}/preview:
 *   get:
 *     summary: 관리자용 비공개 이미지 미리보기
 *     description: '필요 권한: files.create'
 *     tags:
 *       - Admin - Files
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: filename
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       '200':
 *         description: WebP 미리보기 데이터 주소
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     preview:
 *                       type: string
 *       '404':
 *         description: 원본 이미지가 없음
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 * /admin/upload/image/{filename}:
 *   delete:
 *     summary: 업로드 이미지 삭제
 *     tags:
 *       - Admin - Files
 *     security:
 *       - bearerAuth: []
 *     description: '필요 권한: files.delete. 이전 형식의 개별 업로드만 삭제합니다. 해시 이름을 쓰는 관리 이미지는 마지막 사용처가 사라진 뒤 7일간 보관합니다.'
 *     parameters:
 *       - in: path
 *         name: filename
 *         required: true
 *         description: 이전 업로드의 filename
 *         schema:
 *           type: string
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
 *       '404':
 *         description: 대상을 찾을 수 없음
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
/**
 * @swagger
 * /admin/upload/policy:
 *   get:
 *     summary: 현재 적용 중인 이미지 용량과 형식 조회
 *     tags: [Admin - Files]
 *     security: [{ bearerAuth: [] }]
 *     description: '필요 권한: files.create. maxBytes와 formats를 반환합니다.'
 *     responses:
 *       '200':
 *         description: 현재 적용할 업로드 정책
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     maxBytes: { type: integer }
 *                     formats: { type: array, items: { type: string } }
 *       '401': { description: 인증 필요 }
 *       '403': { description: 권한 없음 }
 *       '500': { description: 정책 조회 실패 }
 */
router.get('/upload/policy', authenticateToken, requirePermission('files.create'), async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, data: await readUploadPolicy(SiteSettings) });
});

router.post('/upload/image',
    authenticateToken,
    requirePermission('files.create'),
    logActivity('upload_image'),
    async (req, res, next) => {
        res.locals.managedImage = true;
        const policy = await readUploadPolicy(SiteSettings);
        res.locals.allowedImageTypes = policy.formats;
        res.locals.uploadMaxBytes = policy.maxBytes;
        next();
    },
    uploadImage,
    async (req, res) => {
        try {
            if (!req.file) {
                return res.status(400).json({
                    success: false,
                    message: '업로드할 이미지 파일이 없습니다.'
                });
            }

            if (req.aborted || res.headersSent || res.writableEnded || res.destroyed) return;
            const image = await inspectImage(req.file.buffer, req.file.mimetype, res.locals.allowedImageTypes, res.locals.uploadMaxBytes);
            const asset = await registerImage(image);
            return res.json({
                success: true,
                message: '원본 이미지가 저장되었습니다.',
                data: { ...asset, originalName: req.file.originalname }
            });
        } catch (error) {
            if (mediaFailure(res, error)) return;
            logger.error('이미지 업로드 실패', buildErrorLog(error, req));
            res.status(500).json({
                success: false,
                message: '이미지 업로드에 실패했습니다.'
            });
        }
    }
);

router.get('/upload/image/:filename/preview',
    authenticateToken,
    requirePermission('files.create'),
    async (req, res) => {
        res.set('Cache-Control', 'private, no-store');
        const { filename } = req.params;
        const preview = filenamePattern.test(filename) ? await adminPreview(filename) : null;
        if (!preview) return res.status(404).json({ success: false, message: '미리보기를 찾을 수 없습니다.' });
        res.json({ success: true, data: { preview } });
    }
);

router.delete('/upload/image/:filename',
    authenticateToken,
    requirePermission('files.delete'),
    logActivity('delete_image'),
    async (req, res) => {
        try {
            const result = await deleteUploadedImage(req.params.filename);
            if (!result.deleted) {
                return res.status(result.status).json({
                    success: false,
                    message: result.message
                });
            }

            res.json({
                success: true,
                message: result.message
            });

        } catch (error) {
            logger.error('이미지 삭제 실패', buildErrorLog(error, req));
            res.status(500).json({
                success: false,
                message: '이미지 삭제에 실패했습니다.'
            });
        }
    }
);

module.exports = router;
export {};
