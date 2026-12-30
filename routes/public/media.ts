import { Router } from 'express';
import { filenamePattern } from '../../utils/upload/content';
import { getPublicImage } from '../../models/media';

const router = Router();

/**
 * @swagger
 * /public/media/{filename}:
 *   get:
 *     summary: 현재 공개된 이미지의 전송 정보 조회
 *     tags: [Media]
 *     parameters:
 *       - in: path
 *         name: filename
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       '200':
 *         description: 파일명, 바이트 수, 미리보기·압축본·경량 동영상의 SHA-256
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
 *                     filename:
 *                       type: string
 *                     size_bytes:
 *                       type: integer
 *                     preview_sha256:
 *                       type: string
 *                     br_sha256:
 *                       type: string
 *                       nullable: true
 *                     video_sha256:
 *                       type: string
 *                       nullable: true
 *                     stream_sha256:
 *                       type: string
 *                       nullable: true
 *                       description: 앞 조각부터 재생하는 무음 MP4의 SHA-256
 *       '404':
 *         description: 공개 이미지가 아님
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/media/:filename', async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const filename = req.params.filename;
    const data = filenamePattern.test(filename) ? await getPublicImage(filename, res.locals.publicSections) : null;
    if (!data) return res.status(404).json({ success: false, message: '공개 이미지를 찾을 수 없습니다.' });
    res.json({ success: true, data });
});

module.exports = router;
