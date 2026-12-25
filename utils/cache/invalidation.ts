import { isShared } from '../redis-cache/shared';
import { invalidateResponses, invalidateViewResponses } from './shared-responses';

type CacheInvalidationContext = {
    delPattern: (pattern: string) => number;
};

type ResourceInput = string | string[] | null | undefined | false;

const patternMap: Record<string, string[]> = {
    blog: ['^blog_posts:', '^blog_post:', '^blog_post_admin:'],
    projects: ['^projects:', '^project:'],
    skills: ['^skills:', '^skill:'],
    personal_info: ['^personal_info:', '^personal:', '^settings:'],
    social_links: ['^social_links:', '^social:'],
    experiences: ['^experiences:', '^experience:'],
    interests: ['^interests:', '^interest:'],
    settings: ['^settings:']
};

module.exports = {
    async invalidateView(group: 'blog' | 'projects', slug: string) {
        if (isShared()) return invalidateViewResponses(group, slug);
        return this.invalidateResources(group);
    },

    /**
     * @description 리소스 이름 기준으로 관련 캐시를 무효화한다.
     * @param {...string|string[]} resources 캐시를 비울 리소스 이름
     * @returns 삭제된 로컬 캐시 키 개수
     */
    invalidateResources(this: CacheInvalidationContext, ...resources: ResourceInput[]): number | Promise<number> {
        const normalizedResources = resources
            .flat()
            .filter((resource): resource is string => Boolean(resource));
        const patterns = new Set(
            normalizedResources.flatMap((resource) => patternMap[resource] || [`^${resource}:`])
        );

        let deletedCount = 0;
        patterns.forEach((pattern) => {
            deletedCount += this.delPattern(pattern);
        });

        if (isShared()) {
            return invalidateResponses(normalizedResources).then(() => deletedCount);
        }
        return deletedCount;
    }
};

export {};
