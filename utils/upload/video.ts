import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shared = '/srv/portfolio2/shared/bin/ffmpeg';
const maxBytes = 20 * 1024 * 1024;
const scale = "scale=w='max(2,min(640,iw))':h='max(2,min(960,ih))':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,format=yuv420p";

// 입력은 검증한 GIF 바이트만 표준 입력으로 전달한다. 외부 주소나 업로드 파일명은 변환기에 전달하지 않는다.
async function encode(gif: Buffer) {
    const cwd = await mkdtemp(join(tmpdir(), 'noonday-video-'));
    try {
        const binary = process.env.FFMPEG_PATH || (existsSync(shared) ? shared : 'ffmpeg');
        const job = spawn(binary, [
            '-hide_banner', '-loglevel', 'error', '-xerror', '-max_alloc', '201326592',
            '-threads', '1', '-filter_threads', '1', '-protocol_whitelist', 'pipe',
            '-f', 'gif', '-ignore_loop', '1', '-i', 'pipe:0', '-map', '0:v:0', '-map_metadata', '-1', '-an',
            '-vf', scale, '-fps_mode', 'vfr', '-c:v', 'libx264', '-crf', '26', '-preset', 'fast',
            '-threads', '2', '-bf', '0', '-movflags', '+faststart', '-fs', String(maxBytes + 1), 'motion.mp4'
        ], {
            cwd, stdio: ['pipe', 'ignore', 'ignore'], timeout: 30_000, killSignal: 'SIGKILL',
            env: { PATH: process.env.PATH, LANG: 'C' }
        });
        await new Promise<void>((resolve, reject) => {
            job.on('error', reject);
            job.stdin.on('error', () => job.kill('SIGKILL'));
            job.on('close', code => code === 0 ? resolve() : reject(new Error('GIF 동영상 생성 실패')));
            job.stdin.end(gif);
        });
        const path = join(cwd, 'motion.mp4');
        if ((await stat(path)).size > maxBytes) throw new Error('동영상 크기 초과');
        const video = await readFile(path);
        const moov = video.indexOf('moov');
        if (video.indexOf('ftyp') !== 4 || moov < 8 || moov > video.indexOf('mdat') || !video.includes('avc1')) {
            throw new Error('동영상 파일 검증 실패');
        }
        return video;
    } finally {
        await rm(cwd, { recursive: true, force: true });
    }
}

// 운영 서버의 CPU를 다른 요청과 나눠 쓰기 위해 워커마다 한 번에 한 파일만 변환한다.
let next = Promise.resolve();
export function makeVideo(gif: Buffer) {
    const result = next.then(() => encode(gif));
    next = result.then(() => {}, () => {});
    return result;
}
