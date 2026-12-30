import type { NextFunction, Request, Response } from 'express';

const SiteSettings = require('../models/site-settings');
const { buildPaginationMeta, parsePagination } = require('../utils/pagination');

async function maintenance(req: Request, res: Response, next: NextFunction) {
    const { maintenance: paused, blog, projects } = await SiteSettings.getPublicAccess();
    if (!paused) {
        res.locals.publicSections = { blog, projects };
        const closed = (!blog && /^\/posts(?:\/|$)/i.test(req.path)) ||
            (!projects && /^\/projects(?:\/|$)/i.test(req.path));
        if (!closed) return next();
        res.set('Cache-Control', 'no-store');
        if (['GET', 'HEAD'].includes(req.method) && /^\/(posts|projects)\/?$/i.test(req.path)) {
            const filters = parsePagination(req.query, { defaultLimit: 10, maxLimit: 50 });
            return res.json({ success: true, data: [], pagination: buildPaginationMeta(filters, 0) });
        }
        return res.status(404).json({ success: false, message: '공개된 콘텐츠를 찾을 수 없습니다.' });
    }
    res.set('Cache-Control', 'no-store');
    if (req.method === 'GET' || req.method === 'HEAD') {
        if (/^\/settings\/?$/i.test(req.path)) {
            const { page_content } = await SiteSettings.getPublicSettings();
            const notice = Object.fromEntries(['maintenanceLabel', 'maintenanceTitle', 'maintenanceDescription']
                .filter(key => typeof page_content?.[key] === 'string').map(key => [key, page_content[key]]));
            return res.json({ success: true, data: {
                maintenance_mode: true, ...(Object.keys(notice).length && { page_content: notice })
            } });
        }
        // 배포 상태 확인에 쓰는 공개 목록은 점검 중에도 빈 목록으로 응답한다.
        if (/^\/projects\/?$/i.test(req.path)) return res.json({ success: true, data: [], maintenance: true });
    }
    res.set('Retry-After', '300');
    return res.status(503).json({ success: false, message: '사이트를 점검하고 있습니다. 잠시 후 다시 방문해 주세요.' });
}

module.exports = { maintenance };
