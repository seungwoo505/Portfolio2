import type { Request, Response } from 'express';

const { AI_ROUTE_TIMEOUT } = require('./config');

const canRespond = (req: Request, res: Response): boolean => (
    !req.aborted && !res.headersSent && !res.writableEnded && !res.destroyed
);

const withTimeout = async <T>(req: Request, res: Response, start: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const controller = new AbortController();
    let rejectInterruption!: (error: Error) => void;
    const interruption = new Promise<never>((_, reject) => { rejectInterruption = reject; });
    const interrupt = (error: Error) => {
        if (controller.signal.aborted) return;
        rejectInterruption(error);
        controller.abort(error);
    };
    const onResponseEnd = () => interrupt(new Error('AI 요청 연결이 종료되었습니다.'));
    const timeoutId = setTimeout(() => {
        interrupt(Object.assign(new Error('AI 요청 시간이 초과되었습니다.'), { code: 'AI_ROUTE_TIMEOUT' }));
    }, AI_ROUTE_TIMEOUT);
    // Finish also covers middleware sending its deadline response on an open socket.
    res.once('finish', onResponseEnd);
    res.once('close', onResponseEnd);

    try {
        if (!canRespond(req, res)) {
            onResponseEnd();
            return await interruption;
        }
        return await Promise.race([interruption, start(controller.signal)]);
    } finally {
        clearTimeout(timeoutId);
        res.removeListener('finish', onResponseEnd);
        res.removeListener('close', onResponseEnd);
    }
};

module.exports = {
    canRespond,
    withTimeout
};
