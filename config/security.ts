import type { NextFunction, Request, Response } from 'express';

const crypto = require("crypto");
const path = require("path");
const express = require("express");
const compression = require("compression");
const cookieParser = require("cookie-parser");
const cors = require("cors");
const helmet = require("helmet");
const loopbackHosts = ["localhost", "127.0.0.1", "[::1]"];

const parseTrustProxy = (value: unknown) => {
    const normalized = String(value || "").trim().toLowerCase();
    if (!normalized || ["0", "false", "off", "no"].includes(normalized)) {
        return false;
    }
    if (["1", "true", "on", "yes"].includes(normalized)) {
        return 1;
    }

    const numericValue = Number(normalized);
    if (Number.isInteger(numericValue) && numericValue >= 0) {
        return numericValue;
    }

    return value;
};

const requestIdMiddleware = (req: Request, res: Response, next: NextFunction): void => {
    const incomingRequestId = req.headers["x-request-id"];
    req.requestId = typeof incomingRequestId === "string" && incomingRequestId.trim()
        ? incomingRequestId.trim()
        : crypto.randomUUID();
    res.setHeader("X-Request-Id", req.requestId);
    next();
};

const configureCoreMiddleware = (app: any): void => {
    const trustProxy = parseTrustProxy(process.env.TRUST_PROXY);
    app.set("trust proxy", trustProxy);

    app.use(compression({
        level: 7,
        threshold: 512,
        filter: (req: Request, res: Response) => {
            if (req.headers["x-no-compression"]) {
                return false;
            }
            return compression.filter(req, res);
        },
        chunkSize: 16 * 1024,
        windowBits: 15,
        memLevel: 8,
    }));

    app.use(express.json({
        limit: "3mb",
        strict: false,
        type: "application/json",
        verify: undefined,
    }));

    app.use(express.urlencoded({
        extended: true,
        limit: "3mb",
        parameterLimit: 300,
        verify: undefined,
    }));

    app.use(cookieParser());
    app.use(requestIdMiddleware);
};

const parseHttpUrl = (value: string | undefined): URL | null => {
    if (!value?.trim()) return null;
    try {
        const url = new URL(value.trim());
        return ['http:', 'https:'].includes(url.protocol) ? url : null;
    } catch {
        return null;
    }
};

const getDevelopmentOrigins = (url: URL | null): string[] => {
    if (!url) return [];
    const isDevelopment = (process.env.NODE_ENV || 'development') === 'development';
    if (!isDevelopment || !loopbackHosts.includes(url.hostname)) return [url.origin];

    const port = url.port ? `:${url.port}` : '';
    return loopbackHosts.map(host => `${url.protocol}//${host}${port}`);
};

const configureSecurityMiddleware = (app: any): void => {
    const allowedOrigins = getDevelopmentOrigins(parseHttpUrl(process.env.LOCALHOST));
    const deploymentUrl = parseHttpUrl(process.env.MY_HOST);
    if (deploymentUrl) allowedOrigins.push(deploymentUrl.origin);
    const additionalUrl = parseHttpUrl(process.env.CORS_ADDITIONAL_ORIGIN);
    if (additionalUrl?.protocol === 'https:') allowedOrigins.push(additionalUrl.origin);
    app.use(
        cors({
            origin: allowedOrigins,
            credentials: true,
            exposedHeaders: [
                "X-New-Token",
                "X-New-Refresh-Token"
            ],
        })
    );

    app.use(helmet({
        contentSecurityPolicy: process.env.NODE_ENV === "production" ? {
            directives: {
                defaultSrc: ["'self'"],
                styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
                fontSrc: ["'self'", "https://fonts.gstatic.com"],
                imgSrc: ["'self'", "data:", "https:"],
                scriptSrc: ["'self'"],
                connectSrc: ["'self'"],
                frameSrc: ["'none'"],
                objectSrc: ["'none'"],
                upgradeInsecureRequests: [],
            },
        } : false,
        hsts: process.env.NODE_ENV === "production" ? {
            maxAge: 31536000,
            includeSubDomains: true,
            preload: true
        } : false,
        noSniff: true,
        xssFilter: true,
        referrerPolicy: { policy: "strict-origin-when-cross-origin" }
    }));
};

const mountStaticAssets = (app: any): void => {
    app.use("/uploads/images", express.static(path.join(__dirname, "..", "uploads", "images"), {
        dotfiles: "deny",
        immutable: true,
        index: false,
        maxAge: "1y",
        setHeaders: (res: Response) => {
            res.setHeader("Cross-Origin-Resource-Policy", "same-site");
        }
    }));
};

module.exports = {
    configureCoreMiddleware,
    configureSecurityMiddleware,
    mountStaticAssets,
    parseTrustProxy
};
