import type { Server } from "http";

require("dotenv").config({ quiet: true });

const http = require("http");
const logger = require("./log");
const { validateProductionEnv } = require("./utils/env-validation");
const { loadContactTransport } = require("./utils/contact-mail");
const { purgeExpiredIps } = require("./models/visitor-stats");
const { app, port, REQUEST_TIMEOUT, AI_REQUEST_TIMEOUT } = require("./app");

const productionEnvValidation = validateProductionEnv(process.env);

if (!productionEnvValidation.ok) {
    logger.error("운영 환경 변수 검증 실패", {
        errors: productionEnvValidation.errors
    });
    process.exit(1);
}

app.locals.contactTransport = loadContactTransport();
app.locals.pendingContactNotifications = new Set<Promise<void>>();
const server: Server = http.createServer(app);
const bindHost = process.env.BIND_HOST?.trim() || undefined;

if (process.env.PORTFOLIO_WORKERS === '2') {
    let stopping = false;
    const drain = () => {
        if (stopping) return;
        stopping = true;
        setTimeout(() => process.exit(1), 12000).unref();
        server.close(async () => {
            await Promise.allSettled(app.locals.pendingContactNotifications);
            await Promise.allSettled([require('./db').end(), require('./utils/redis-cache').disconnect()]);
            process.exit(0);
        });
    };
    process.on('SIGTERM', drain);
    process.on('SIGINT', drain);
}

logger.info("포트폴리오 서버 시작 중...");
logger.info("환경 설정", {
    nodeEnv: process.env.NODE_ENV || "development",
    port,
    dbHost: process.env.DB_HOST || "localhost",
    dbSchema: process.env.DB_SCHEMA || "portfolio_db",
    corsOrigins: [process.env.LOCALHOST, process.env.MY_HOST].filter(Boolean),
    protocol: "http",
    tlsTermination: "reverse-proxy",
    requestTimeout: `${REQUEST_TIMEOUT}ms`,
    aiRequestTimeout: `${AI_REQUEST_TIMEOUT}ms`
});

server.listen(port, bindHost, () => {
    if (!process.env.PORTFOLIO_WORKER_SLOT || process.env.PORTFOLIO_WORKER_SLOT === '1') {
        const clean = async () => {
            try {
                await purgeExpiredIps();
            } catch {
                logger.error('만료된 방문 IP 삭제 실패');
            }
            if (server.listening) setTimeout(clean, 60_000).unref();
        };
        void clean();
        const cleanImages = async () => {
            try {
                const removed = await require('./models/media-cleanup').cleanupImages();
                if (removed) logger.info('7일 지난 미사용 이미지 정리', { removed });
            } catch {
                logger.error('미사용 이미지 정리 실패');
            }
            if (server.listening) setTimeout(cleanImages, 15 * 60_000).unref();
        };
        void cleanImages();
    }
    logger.info(`포트폴리오 서버가 포트 ${port}에서 실행 중입니다`);
    logger.info(`데이터베이스: ${process.env.DB_HOST}의 ${process.env.DB_SCHEMA}`);
    logger.info(`CORS 허용 도메인: ${[process.env.LOCALHOST, process.env.MY_HOST].join(", ")}`);
    logger.info("서버 시작이 성공적으로 완료되었습니다");
});
