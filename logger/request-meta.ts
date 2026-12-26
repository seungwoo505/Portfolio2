import type { Request } from 'express';

type RequestMetaExtra = Record<string, unknown>;

const adminFromRequest = (req: Request | null | undefined) => {
    if (!req?.admin) {
        return null;
    }

    return {
        id: req.admin.id,
        username: req.admin.username,
        role: req.admin.role
    };
};

const isVisitRequest = (req: Request | null | undefined) =>
    /^\/public\/visits\/?(?:\?|$)/i.test(req?.originalUrl || req?.url || '');

const canLogBody = (req: Request) => req.method !== 'GET' && !isVisitRequest(req) &&
    !/^\/admin\/(?:projects|personal-info|settings|blog|upload)(?:\/|\?|$)/i.test(req.originalUrl || req.url || '');

const requestMeta = (req: Request | null | undefined, extra: RequestMetaExtra = {}) => ({
    requestId: req?.requestId,
    method: req?.method,
    path: req?.originalUrl || req?.url,
    ip: isVisitRequest(req) ? undefined : req?.ip || req?.connection?.remoteAddress,
    admin: adminFromRequest(req),
    ...extra
});

module.exports = {
    isVisitRequest,
    canLogBody,
    adminFromRequest,
    requestMeta
};
