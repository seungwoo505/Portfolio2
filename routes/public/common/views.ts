import type { Request } from 'express';

const logger = require('../../../log');
const { CacheUtils, cacheKey, hashCachePart } = require('./cache');
const { PUBLIC_VIEW_DEDUPE_TTL_SECONDS } = require('./config');

type ViewTarget = { id: number; slug: string; view_count: number };
type ViewResult = { counted: boolean; view_count: number | null };

type IncrementViewOptions = {
    resourceType: string;
    slug: string;
    req: Request;
    loadTarget: () => Promise<ViewTarget | null>;
    increment: (id: number) => Promise<boolean>;
    invalidate?: (canonicalSlug: string) => unknown;
};

const getClientFingerprint = (req: Request): string => hashCachePart([
    req.ip,
    req.headers['user-agent'] || ''
].join('|'));

const getViewDedupeKey = (resourceType: string, slug: string, req: Request): string => cacheKey(
    'view_dedupe',
    resourceType,
    slug,
    getClientFingerprint(req)
);

const incrementViewOnce = async ({ resourceType, slug, req, loadTarget, increment, invalidate }: IncrementViewOptions): Promise<ViewResult | null> => {
    const target = await loadTarget();
    if (!target) return null;

    const canonicalSlug = target.slug || slug;
    const dedupeKey = getViewDedupeKey(resourceType, canonicalSlug, req);
    const token = await CacheUtils.claim(dedupeKey, PUBLIC_VIEW_DEDUPE_TTL_SECONDS);
    if (!token) {
        return { counted: false, view_count: target.view_count };
    }

    let counted: boolean;
    try {
        counted = await increment(target.id);
    } catch (error) {
        await CacheUtils.release(dedupeKey, token);
        throw error;
    }

    if (counted) {
        try {
            await invalidate?.(canonicalSlug);
        } catch (error) {
            logger.error('조회수 캐시 무효화 실패', {
                requestId: req.requestId,
                resourceType,
                slug,
                error: error instanceof Error ? error.message : String(error)
            });
        }
    } else {
        await CacheUtils.release(dedupeKey, token);
    }

    try {
        const current = await loadTarget();
        return { counted, view_count: current?.id === target.id ? current.view_count : null };
    } catch (error) {
        logger.error('갱신 후 조회수 읽기 실패', {
            requestId: req.requestId,
            resourceType,
            slug,
            error: error instanceof Error ? error.message : String(error)
        });
        return { counted, view_count: null };
    }
};

module.exports = {
    getClientFingerprint,
    incrementViewOnce
};
