import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { CACHE_EDITING, CACHE_REVISION, isShared, sharedClient, unavailable } from '../utils/redis-cache/shared';

const logger = require('../log');
const contentRoutes = new Set([
    'blog', 'projects', 'tags', 'settings', 'personal-info', 'social-links',
    'contributions', 'skills', 'experiences', 'interests', 'comments'
]);

async function markEditing() {
    const id = randomUUID();
    const client = await sharedClient();
    // DB 변경 전에 이전 키를 폐기하고, 겹친 저장이 모두 끝날 때까지 캐시를 우회한다.
    await client.multi()
        .incr(CACHE_REVISION)
        .sAdd(CACHE_EDITING, id)
        .expire(CACHE_EDITING, 300)
        .exec();

    return () => {
        void client.sRem(CACHE_EDITING, id).catch(() => {
            logger.warn('공개 캐시 저장 표시 해제 실패. 만료 전까지 원본을 조회합니다.');
        });
    };
}

export const beginPublicContentWrite: RequestHandler = async (req, res, next) => {
    const resource = req.route?.path?.split('/')[1];
    if (!isShared() || !contentRoutes.has(resource)) return next();

    const pending = markEditing();
    let timer: NodeJS.Timeout | undefined;
    let release: () => void;
    try {
        const timeout = new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error('공개 캐시 변경 알림 지연')), 1000);
        });
        release = await Promise.race([pending, timeout]);
    } catch (error) {
        // 시간 초과 후 뒤늦게 등록된 표시는 DB 변경 없이 바로 제거한다.
        void pending.then(cleanup => cleanup(), () => {});
        return next(unavailable(error));
    } finally {
        clearTimeout(timer);
    }
    if (req.aborted || res.destroyed || res.writableEnded) return release();
    // 저장이 시작된 뒤에는 연결이 끊겨도 DB 변경이 진행될 수 있어 close에서 해제하지 않는다.
    res.once('finish', release);
    next();
};
