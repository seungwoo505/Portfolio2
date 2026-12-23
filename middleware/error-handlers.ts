import type { NextFunction, Request, Response } from 'express';

const logger = require("../log");
const { isVisitRequest } = require('../logger/request-meta');
const { buildErrorResponse } = require("../utils/error-response");
const { sendJson, sendNotFound } = require("../utils/api-response");

type ErrorLike = Error & {
    status?: unknown;
    statusCode?: unknown;
    type?: unknown;
    body?: unknown;
};

const notFoundHandler = (req: Request, res: Response) => {
    sendNotFound(res, "요청하신 리소스를 찾을 수 없습니다.", {
        path: req.originalUrl
    });
};

const errorHandler = (error: ErrorLike, req: Request, res: Response, _next: NextFunction) => {
    const errorResponse = buildErrorResponse(error, {
        nodeEnv: process.env.NODE_ENV
    });
    const visit = isVisitRequest(req);
    const errorInfo = {
        message: visit ? '방문 기록 요청 오류' : error.message,
        stack: visit ? undefined : error.stack,
        method: req.method,
        url: visit ? '/public/visits' : req.originalUrl,
        requestId: req.requestId,
        ip: visit ? undefined : req.ip,
        userAgent: visit ? undefined : req.headers["user-agent"],
        body: req.method !== "GET" && !visit ? logger.redact(req.body) : undefined,
        statusCode: errorResponse.statusCode
    };

    if (errorResponse.isClientError) {
        logger.warn("클라이언트 오류", errorInfo);
    } else {
        logger.error("서버 오류", errorInfo);
    }

    sendJson(res, errorResponse.statusCode, errorResponse.body);
};

module.exports = {
    notFoundHandler,
    errorHandler
};
