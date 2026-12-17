'use strict';

const cluster = require('node:cluster');

// 두 서비스 모두 릴리스의 기존 실행 인자와 작업 디렉터리를 그대로 사용한다.
const args = process.argv.slice(2);
const execArgv = [];
if (args[0]?.startsWith('--env-file=')) execArgv.push(args.shift());
if (args[0] === '--import') execArgv.push(...args.splice(0, 2));
const exec = args.shift();
if (!exec || exec.startsWith('-')) throw new Error('워커 실행 파일을 지정하세요.');

const workerCount = 2;
cluster.schedulingPolicy = cluster.SCHED_RR;
cluster.setupPrimary({ exec, args, execArgv });

let stopping = false;
const timers = new Set();

function stop(code) {
    if (stopping) return;
    stopping = true;
    process.exitCode = code;
    for (const timer of timers) clearTimeout(timer);
    for (const worker of Object.values(cluster.workers)) worker.process.kill('SIGTERM');
    setTimeout(() => {
        for (const worker of Object.values(cluster.workers)) worker.process.kill('SIGKILL');
    }, 15000).unref();
}

function launch(slot, failures = 0) {
    if (stopping) return;
    const started = Date.now();
    const worker = cluster.fork({
        PORTFOLIO_WORKERS: String(workerCount),
        PORTFOLIO_WORKER_SLOT: String(slot)
    });
    worker.on('listening', ({ port }) => {
        console.log('워커 준비 완료', { slot, pid: worker.process.pid, port });
    });
    worker.on('exit', (code, signal) => {
        if (stopping) return;
        const attempts = Date.now() - started > 30000 ? 1 : failures + 1;
        console.error('워커 종료', { slot, pid: worker.process.pid, code, signal, attempts });
        if (attempts >= 5) return stop(1);
        const timer = setTimeout(() => {
            timers.delete(timer);
            launch(slot, attempts);
        }, 250 * 2 ** (attempts - 1));
        timers.add(timer);
    });
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
for (let slot = 1; slot <= workerCount; slot++) launch(slot);
