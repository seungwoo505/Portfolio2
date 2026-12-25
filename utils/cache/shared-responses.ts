import { randomUUID } from 'node:crypto';
import { CACHE_EDITING, CACHE_REVISION, PREFIX, digest, sharedClient } from '../redis-cache/shared';

const logger = require('../../log');

// 관리자용 초안과 비공개 글을 포함하는 조회는 공유 캐시에 넣지 않는다.
function resourceFor(key: string) {
    if (key.startsWith('social_links:public:')) return 'social_links';
    if (key.startsWith('blog_posts:featured:') || /^blog_posts:all:[0-9]+:[0-9]+:true$/.test(key)) return 'blog';
    return null;
}

export async function responseKey(key: string): Promise<string | null> {
    const group = resourceFor(key);
    if (!group) return null;
    try {
        const client = await sharedClient();
        const [[revision, version], editing] = await client.multi()
            .mGet([CACHE_REVISION, CACHE_REVISION + ':' + group])
            .exists(CACHE_EDITING)
            .execTyped();
        if (editing) return null;
        // 변경 이전에 시작된 조회는 이전 버전에만 쓸 수 있고 기존 키는 TTL로 정리된다.
        return `${PREFIX}cache:entry:${revision ?? 0}:${group}:${version ?? 0}:${digest(key)}`;
    } catch {
        return null;
    }
}

export async function invalidateViewResponses(group: 'blog' | 'projects', slug: string) {
    const client = await sharedClient();
    const prefix = CACHE_REVISION + ':' + group;
    // 목록은 이전 웹 배포본과도 버전을 공유한다. 상세 버전은 60초짜리 본문보다 오래 보존한다.
    await client.multi().incr(prefix)
        .set(prefix + ':detail:' + digest(slug), randomUUID(), { EX: 120 })
        .exec();
}

export async function invalidateResponses(resources: string[]) {
    const targets = ['blog', 'projects', 'social_links'].filter(group => resources.includes(group));
    if (!targets.length) return;
    try {
        const client = await sharedClient();
        const updates = client.multi();
        for (const group of targets) {
            const prefix = CACHE_REVISION + ':' + group;
            updates.incr(prefix);
            if (group !== 'social_links') updates.incr(prefix + ':details');
        }
        await updates.exec();
    } catch {
        logger.warn('공유 응답 캐시 무효화 실패', { targets });
    }
}
