import type { Request, Response, Router } from 'express';
import { publicPage, projectProjection, bodyText, preview, summaryLimit } from './common/projections';
import { mediaFilename } from '../../utils/upload/content';
import { publicContentDates } from '../../utils/content-dates';

const express = require('express');
const Projects = require('../../models/projects');
const { isValidSlug } = require('../../utils/slug');
const { sendSuccess } = require('../../utils/api-response');
const {
    CacheUtils,
    badRequest,
    buildProjectFilters,
    fail,
    incrementViewOnce,
    notFound,
    preventContentCaching
} = require('./common');

const router: Router = express.Router();
router.use('/projects', preventContentCaching);

/**
 * @swagger
 * /public/projects/covers/{file}:
 *   get:
 *     summary: 공개 프로젝트가 현재 사용하는 이전 GIF 표지 확인
 *     tags: [Projects]
 *     security: []
 *     parameters:
 *       - { in: path, name: file, required: true, schema: { type: string } }
 *     responses:
 *       '200':
 *         description: 일치하는 관리 이미지 파일명
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success: { type: boolean }
 *                 data:
 *                   type: object
 *                   properties:
 *                     file: { type: string }
 *       '404': { description: 등록되지 않았거나 더 이상 사용하지 않는 표지 }
 *       '500': { description: 조회 실패 }
 */
router.get('/projects/covers/:file', async (req: Request, res: Response) => {
    const { file } = req.params;
    const missing = () => notFound(res, '표지를 찾을 수 없습니다.');
    if (typeof file !== 'string' || !/^[a-f0-9]{64}\.gif$/.test(file)) return missing();
    try {
        const project = await Projects.getLegacyCover(file);
        const current = project && mediaFilename(project.featured_image);
        return current && (current === file || current === file.replace('.gif', '-p.gif'))
            ? sendSuccess(res, { file: current }) : missing();
    } catch (error) {
        return fail(res, error, req, '이전 표지를 확인하지 못했습니다.');
    }
});

/**
 * @swagger
 * /public/projects:
 *   get:
 *     summary: 공개 프로젝트 목록 조회
 *     tags:
 *       - Projects
 *     security: []
 *     description: 게시된 프로젝트만 반환합니다. 프로젝트를 끄면 목록은 빈 배열이며 상세와 조회수, 표지는 404입니다. data의 skills와 tags는 이름 배열, images는 이미지 URL 배열이며 pagination은 최상위 필드입니다.
 *     parameters:
 *       - in: query
 *         name: projection
 *         description: cards는 화면 순서와 필터 정보(facets), body는 검색용 본문, home은 홈 표시 필드만 제공합니다. cards는 제목과 표시 순서 오름차순, 그 외 내림차순이며 범위 밖 페이지는 끝 페이지로 보정합니다.
 *         schema:
 *           type: string
 *           enum: [cards, body, home]
 *       - in: query
 *         name: filter
 *         description: cards에 적용할 기술·스킬·태그 이름의 JSON 문자열 배열입니다. 선택값 중 하나 이상과 일치하는 항목을 반환합니다.
 *         schema:
 *           type: string
 *       - in: query
 *         name: view
 *         required: false
 *         description: list는 요약과 설명이 없을 때 최대 160자의 미리보기를, search는 검색용 본문을 제공합니다. 둘 다 갤러리와 편집 JSON을 생략합니다.
 *         schema:
 *           type: string
 *           enum: [list, search]
 *       - in: query
 *         name: page
 *         required: false
 *         description: 페이지 번호. 범위를 벗어난 정수는 1~10000으로 보정하고, 정수가 아니면 1을 사용합니다.
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 10000
 *           default: 1
 *       - in: query
 *         name: limit
 *         required: false
 *         description: 페이지당 개수. 범위를 벗어난 정수는 1~50으로 보정하고, 정수가 아니면 10을 사용합니다.
 *         schema:
 *           type: integer
 *           minimum: 1
 *           maximum: 50
 *           default: 10
 *       - in: query
 *         name: search
 *         required: false
 *         description: 제목, 요약, 설명, 본문, 기술명(기술 문자열, 연결된 스킬과 프로젝트 태그)에서 한글 초성 검색을 지원하며 %, _ 등의 기호는 문자 그대로 찾습니다.
 *         schema:
 *           type: string
 *       - in: query
 *         name: tags
 *         required: false
 *         description: 태그 슬러그 중 하나라도 일치하는 항목 쉼표로 구분하거나 같은 키를 반복할 수 있습니다.
 *         schema:
 *           type: array
 *           items:
 *             type: string
 *         style: form
 *         explode: false
 *       - in: query
 *         name: skills
 *         required: false
 *         description: >-
 *           기술 이름 중 하나라도 일치하는 프로젝트를 조회합니다. 같은 키를 반복하면 각 항목의 쉼표를 보존합니다
 *           (예 skills=CI%2C%20CD&skills=React). 단일 skills 문자열은 기존 CSV로 해석합니다
 *           (예 skills=React,Node.js). 쉼표 포함 기술명 하나는 skills[]=CI%2C%20CD를 사용합니다.
 *         schema:
 *           type: array
 *           items:
 *             type: string
 *         style: form
 *         explode: true
 *       - in: query
 *         name: skills[]
 *         required: false
 *         description: >-
 *           쉼표 포함 단일 기술명도 보존하는 명시 배열입니다 (예 skills[]=CI%2C%20CD).
 *           여러 기술명은 같은 skills[] 키를 반복합니다. 각 항목의 앞뒤 공백은 제거합니다.
 *           skills와 함께 제공하면 skills[]만 사용합니다.
 *         schema:
 *           type: array
 *           items:
 *             type: string
 *         style: form
 *         explode: true
 *       - in: query
 *         name: featured
 *         required: false
 *         description: 추천 여부 필터. true/1/yes/on 또는 false/0/no/off를 허용합니다. 생략하면 필터링하지 않습니다.
 *         schema:
 *           type: boolean
 *       - in: query
 *         name: sort
 *         required: false
 *         description: >-
 *           추천 항목이 먼저 나옵니다. display_order는 노출 순서 오름차순, 생성일 내림차순이며 다른 정렬은 order를 따릅니다. 유효하지 않으면 created_at을
 *           사용합니다.
 *         schema:
 *           type: string
 *           enum:
 *             - created_at
 *             - title
 *             - view_count
 *             - display_order
 *           default: display_order
 *       - in: query
 *         name: order
 *         required: false
 *         description: display_order 이외 정렬에 적용됩니다. 유효하지 않으면 desc를 사용합니다.
 *         schema:
 *           type: string
 *           enum:
 *             - asc
 *             - desc
 *           default: asc
 *     responses:
 *       '200':
 *         description: 조회 성공
 *         content:
 *           application/json:
 *             schema:
 *               allOf:
 *                 - $ref: '#/components/schemas/Success'
 *                 - type: object
 *                   properties:
 *                     data:
 *                       type: array
 *                       items:
 *                         type: object
 *                         properties:
 *                           id:
 *                             type: integer
 *                           title:
 *                             type: string
 *                           slug:
 *                             type: string
 *                           description:
 *                             type: string
 *                             nullable: true
 *                           short_description:
 *                             type: string
 *                             nullable: true
 *                           content:
 *                             type: string
 *                             nullable: true
 *                           content_json:
 *                             type: string
 *                             nullable: true
 *                             description: JSON을 직렬화한 본문 문자열
 *                           content_html:
 *                             type: string
 *                             nullable: true
 *                           content_text:
 *                             type: string
 *                             nullable: true
 *                           long_description:
 *                             type: string
 *                             nullable: true
 *                           featured:
 *                             type: boolean
 *                           is_featured:
 *                             type: integer
 *                             enum:
 *                               - 0
 *                               - 1
 *                               - null
 *                             nullable: true
 *                             description: DB의 boolean 값(0 또는 1)
 *                           is_published:
 *                             type: integer
 *                             enum:
 *                               - 0
 *                               - 1
 *                               - null
 *                             nullable: true
 *                             description: DB의 boolean 값(0 또는 1)
 *                           view_count:
 *                             type: integer
 *                             nullable: true
 *                           created_at:
 *                             type: string
 *                             format: date-time
 *                             nullable: true
 *                           updated_at:
 *                             type: string
 *                             format: date-time
 *                             nullable: true
 *                           skills:
 *                             type: array
 *                             items:
 *                               type: string
 *                           tags:
 *                             type: array
 *                             items:
 *                               type: string
 *                           images:
 *                             type: array
 *                             items:
 *                               type: string
 *                         additionalProperties: true
 *                     pagination:
 *                       $ref: '#/components/schemas/PaginationMeta'
 *                   required:
 *                     - success
 *                     - data
 *       '400':
 *         description: 요청 값 또는 형식이 올바르지 않음
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '408':
 *         description: 요청 처리 시간 초과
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
 * /public/projects/{slug}:
 *   get:
 *     summary: 공개 프로젝트 상세 조회
 *     tags:
 *       - Projects
 *     security: []
 *     description: 게시된 프로젝트만 반환합니다. 상세의 skills, tags, images는 각각 연관 레코드 객체 배열입니다.
 *     parameters:
 *       - in: query
 *         name: projection
 *         description: detail은 자체 표지의 원본 크기(바이트)를 포함하고 편집 원본과 비어 있는 갤러리, 중복 설명을 생략합니다. cover는 표지 확인용으로 slug, is_published, featured_image만 반환합니다.
 *         schema:
 *           type: string
 *           enum: [detail, cover]
 *       - in: path
 *         name: slug
 *         required: true
 *         description: 공개 리소스 슬러그
 *         schema:
 *           type: string
 *           minLength: 1
 *           maxLength: 255
 *           pattern: ^[a-z0-9가-힣]+(?:-[a-z0-9가-힣]+)*$
 *         example: portfolio-api
 *     responses:
 *       '200':
 *         description: 조회 성공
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
 *                         meta_title:
 *                           type: string
 *                           nullable: true
 *                           description: 검색과 공유에 쓰는 제목
 *                         meta_description:
 *                           type: string
 *                           nullable: true
 *                           description: 검색과 공유에 쓰는 설명
 *                         title:
 *                           type: string
 *                         slug:
 *                           type: string
 *                         description:
 *                           type: string
 *                           nullable: true
 *                         short_description:
 *                           type: string
 *                           nullable: true
 *                         content:
 *                           type: string
 *                           nullable: true
 *                         content_json:
 *                           type: string
 *                           nullable: true
 *                           description: JSON을 직렬화한 본문 문자열
 *                         content_html:
 *                           type: string
 *                           nullable: true
 *                         content_text:
 *                           type: string
 *                           nullable: true
 *                         long_description:
 *                           type: string
 *                           nullable: true
 *                         featured_image_bytes:
 *                           type: integer
 *                           nullable: true
 *                           description: detail에서만 제공하며 자체 표지가 아니면 null입니다.
 *                         featured:
 *                           type: boolean
 *                         is_operating: { type: integer, enum: [0, 1], description: 현재 운영 표시 }
 *                         period_label: { type: string, nullable: true, description: 날짜 범위의 표시 문구 }
 *                         is_featured:
 *                           type: integer
 *                           enum:
 *                             - 0
 *                             - 1
 *                             - null
 *                           nullable: true
 *                           description: DB의 boolean 값(0 또는 1)
 *                         is_published:
 *                           type: integer
 *                           enum:
 *                             - 0
 *                             - 1
 *                             - null
 *                           nullable: true
 *                           description: DB의 boolean 값(0 또는 1)
 *                         view_count:
 *                           type: integer
 *                           nullable: true
 *                         created_at:
 *                           type: string
 *                           format: date-time
 *                           nullable: true
 *                         updated_at:
 *                           type: string
 *                           format: date-time
 *                           nullable: true
 *                         skills:
 *                           type: array
 *                           items:
 *                             type: object
 *                             properties:
 *                               id:
 *                                 type: integer
 *                               name:
 *                                 type: string
 *                               category_id:
 *                                 type: integer
 *                                 nullable: true
 *                             additionalProperties: true
 *                         tags:
 *                           type: array
 *                           items:
 *                             type: object
 *                             properties:
 *                               id:
 *                                 type: integer
 *                               name:
 *                                 type: string
 *                               slug:
 *                                 type: string
 *                               description:
 *                                 type: string
 *                                 nullable: true
 *                               color:
 *                                 type: string
 *                                 nullable: true
 *                               type:
 *                                 type: string
 *                                 nullable: true
 *                               usage_count:
 *                                 type: integer
 *                             additionalProperties: true
 *                         images:
 *                           type: array
 *                           items:
 *                             type: object
 *                             properties:
 *                               id:
 *                                 type: integer
 *                               project_id:
 *                                 type: integer
 *                               image_url:
 *                                 type: string
 *                               alt_text:
 *                                 type: string
 *                                 nullable: true
 *                               display_order:
 *                                 type: integer
 *                                 nullable: true
 *                             additionalProperties: true
 *                       additionalProperties: true
 *                   required:
 *                     - success
 *                     - data
 *       '400':
 *         description: 요청 값 또는 형식이 올바르지 않음
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '404':
 *         description: 공개된 리소스를 찾을 수 없음
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '408':
 *         description: 요청 처리 시간 초과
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
 * /public/projects/{slug}/view:
 *   post:
 *     summary: 프로젝트 조회수 증가
 *     tags:
 *       - Projects
 *     security: []
 *     description: >-
 *       본문 없이 호출합니다. IP와 User-Agent 조합별로 일정 시간 내 중복 조회를 억제합니다.
 *       실제로 조회수가 증가하면 data.counted가 true입니다. 중복 요청도 200을 반환하며 data.counted는 false입니다.
 *       data.view_count는 데이터베이스에서 확인한 조회수이며, 확인할 수 없으면 null입니다.
 *       기본 중복 억제 시간은 300초이며 PUBLIC_VIEW_DEDUPE_TTL_SECONDS로 조정할 수 있습니다.
 *     parameters:
 *       - in: path
 *         name: slug
 *         required: true
 *         description: 공개 리소스 슬러그
 *         schema:
 *           type: string
 *           minLength: 1
 *           maxLength: 255
 *           pattern: ^[a-z0-9가-힣]+(?:-[a-z0-9가-힣]+)*$
 *         example: portfolio-api
 *     responses:
 *       '200':
 *         description: 조회수 처리 성공
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 data:
 *                   type: object
 *                   properties:
 *                     counted:
 *                       type: boolean
 *                       description: 조회수가 실제로 증가했는지 여부
 *                       example: true
 *                     view_count:
 *                       type: integer
 *                       minimum: 0
 *                       nullable: true
 *                       description: 데이터베이스에서 확인한 조회수
 *                       example: 42
 *                   required:
 *                     - counted
 *                     - view_count
 *                 message:
 *                   type: string
 *                   example: 조회수가 증가되었습니다.
 *               required:
 *                 - success
 *                 - data
 *                 - message
 *       '400':
 *         description: 요청 값 또는 형식이 올바르지 않음
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '404':
 *         description: 공개된 리소스를 찾을 수 없음
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       '408':
 *         description: 요청 처리 시간 초과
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
 *         description: 중복 조회 방지를 보장할 수 없어 일시적으로 요청을 처리할 수 없음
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
function projectListItem({
    content_json, content_html, content, content_text, images, detailed_description, long_description, ...project
}, length = 160) {
    if (project.excerpt?.trim() || project.description?.trim()) return project;
    const text = bodyText({ content_text, content_html, content: content || detailed_description || long_description });
    return { ...project, content_text: preview(text, length) };
}

function projectSearchItem({ content_json, content_html, images, long_description, ...project }) {
    return project;
}

router.get('/projects', async (req: Request, res: Response) => {
    try {
        const filters = buildProjectFilters(req.query);
        if (filters.error) {
            return badRequest(res, filters.error);
        }
        const length = filters.projection === 'cards' || (!filters.projection && filters.view === 'list')
            ? await summaryLimit('projectLength') : undefined;
        const { items, meta } = await publicPage(Projects, filters);
        return sendSuccess(res, items.map(item => {
            if (filters.projection === 'body' || filters.projection === 'home') {
                return publicContentDates(projectProjection(item, filters.projection));
            }
            if (filters.projection === 'cards' || filters.view === 'list') return publicContentDates(projectListItem(item, length));
            if (filters.view === 'search') return publicContentDates(projectSearchItem(item));
            return publicContentDates(item);
        }), meta);
    } catch (error) {
        return fail(res, error, req, '프로젝트 목록을 가져오는데 실패했습니다.');
    }
});

router.post('/projects/:slug/view', async (req: Request, res: Response) => {
    try {
        const { slug } = req.params;
        if (!isValidSlug(slug)) {
            return badRequest(res, '유효한 slug가 필요합니다.');
        }

        const result = await incrementViewOnce({
            resourceType: 'project',
            slug,
            req,
            loadTarget: () => Projects.getPublishedViewTarget(slug),
            increment: (id: number) => Projects.incrementView(id),
            invalidate: (canonicalSlug: string) => CacheUtils.invalidateView('projects', canonicalSlug)
        });
        if (!result) return notFound(res, '프로젝트를 찾을 수 없습니다.');

        return res.json({
            success: true,
            data: result,
            message: result.counted ? '조회수가 증가되었습니다.' : '조회수가 변경되지 않았습니다.'
        });
    } catch (error) {
        return fail(res, error, req, '프로젝트 조회수 증가에 실패했습니다.');
    }
});

router.get('/projects/:slug', async (req: Request, res: Response) => {
    try {
        const { slug } = req.params;
        if (!isValidSlug(slug)) {
            return badRequest(res, '유효한 slug가 필요합니다.');
        }

        if (req.query.projection === 'cover') {
            const cover = await Projects.getPublishedCover(slug);
            return cover ? sendSuccess(res, cover) : notFound(res, '프로젝트를 찾을 수 없습니다.');
        }

        const compact = req.query.projection === 'detail';
        const data = compact ? await Projects.getBySlug(slug, true) : await Projects.getBySlug(slug);

        if (!data || ![true, 1, '1'].includes(data.is_published)) {
            return notFound(res, '프로젝트를 찾을 수 없습니다.');
        }

        if (compact) {
            const { content_json, images, long_description, ...detail } = data;
            if (images?.length) detail.images = images;
            return sendSuccess(res, publicContentDates(detail));
        }
        return sendSuccess(res, publicContentDates(data));
    } catch (error) {
        return fail(res, error, req, '프로젝트 정보를 가져오는데 실패했습니다.');
    }
});

module.exports = router;
