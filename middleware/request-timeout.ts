import type { NextFunction, Request, Response } from 'express';

const logger = require("../log");
const { isVisitRequest } = require('../logger/request-meta');
const { parseIntegerEnv } = require("../utils/env-number");
const { sendError } = require("../utils/api-response");

const writeGuards = new WeakMap<Response, () => boolean>();

const REQUEST_TIMEOUT = parseIntegerEnv(process.env.REQUEST_TIMEOUT, {
    fallback: 2000,
    min: 1,
    clamp: false
});

const AI_REQUEST_TIMEOUT = parseIntegerEnv(process.env.AI_REQUEST_TIMEOUT, {
    fallback: 15000,
    min: 1,
    clamp: false
});

const getRequestTimeout = (req: Request): number => (
    req.originalUrl && /^\/admin\/ai(?:\/|\?|$)/i.test(req.originalUrl)
        ? AI_REQUEST_TIMEOUT
        : REQUEST_TIMEOUT
);

const requestTimeoutMiddleware = (req: Request, res: Response, next: NextFunction) => {
    let isTimedOut = false;
    const requestTimeout = getRequestTimeout(req);
    const deadline = performance.now() + requestTimeout;
    const expireRequest = () => {
        if (!isTimedOut && !res.headersSent) {
            isTimedOut = true;

            logger.warn("요청 타임아웃", {
                method: req.method,
                url: req.originalUrl,
                ip: isVisitRequest(req) ? undefined : req.ip,
                userAgent: req.headers["user-agent"],
                timeout: requestTimeout
            });

            sendError(res, 408, "요청 시간이 초과되었습니다. 잠시 후 다시 시도해주세요.", {
                error: true,
                timeout: requestTimeout
            });
        }
    };
    const timeoutId = setTimeout(expireRequest, requestTimeout);

    writeGuards.set(res, () => {
        if (performance.now() >= deadline) {
            expireRequest();
            return false;
        }
        // A write that cannot be cancelled safely must report its actual result.
        clearTimeout(timeoutId);
        return true;
    });

    const clearRequestTimeout = () => {
        clearTimeout(timeoutId);
        writeGuards.delete(res);
    };
    res.once("finish", clearRequestTimeout);
    res.once("close", clearRequestTimeout);

    next();
};

const beginRequestWrite = (req: Request, res: Response): boolean => (
    !req.aborted && !res.headersSent && !res.writableEnded && !res.destroyed && (writeGuards.get(res)?.() ?? true)
);

module.exports = {
    beginRequestWrite,
    REQUEST_TIMEOUT,
    AI_REQUEST_TIMEOUT,
    requestTimeoutMiddleware
};
