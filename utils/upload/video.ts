import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const shared = '/srv/portfolio2/shared/bin/ffmpeg';
const maxBytes = 20 * 1024 * 1024;
const scale = "scale=w='max(2,min(640,iw))':h='max(2,min(960,ih))':force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos,format=yuv420p";

function encoding(delays?: number[]) {
    if (!delays) return { crf: '26', args: ['-movflags', '+faststart'] };
    const args = ['-movflags', '+empty_moov+default_base_moof+skip_trailer', '-frag_duration', '500000'];
    if (delays.reduce((sum, ms) => sum + ms, 0) < 5000) return { crf: '30', args };
    // 긴 영상의 첫 1초는 기존 품질로 남긴다. 가변 프레임 간격을 고려해 구간을 정한다.
    let first = 0;
    for (let ms = 0; ms < 1000 && first < delays.length; first++) ms += delays[first];
    if (first < delays.length) args.push('-x264-params', 'zones=' + first + ',' + (delays.length - 1) + ',b=0.58');
    return { crf: '26', args };
}

// 입력은 검증한 GIF 바이트만 표준 입력으로 전달한다. 외부 주소나 업로드 파일명은 변환기에 전달하지 않는다.
async function encode(gif: Buffer, delays?: number[]) {
    const cwd = await mkdtemp(join(tmpdir(), 'noonday-video-'));
    try {
        const binary = process.env.FFMPEG_PATH || (existsSync(shared) ? shared : 'ffmpeg');
        const { crf, args } = encoding(delays);
        const job = spawn(binary, [
            '-hide_banner', '-loglevel', 'error', '-xerror', '-max_alloc', '201326592',
            '-threads', '1', '-filter_threads', '1', '-protocol_whitelist', 'pipe',
            '-f', 'gif', '-ignore_loop', '1', '-i', 'pipe:0', '-map', '0:v:0', '-map_metadata', '-1', '-an',
            '-vf', scale, '-fps_mode', 'vfr', '-c:v', 'libx264', '-crf', crf, '-preset', 'fast',
            '-threads', '2', '-bf', '0', ...args, '-fs', String(maxBytes + 1), 'motion.mp4'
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
        const moof = video.indexOf('moof');
        const mdat = video.indexOf('mdat');
        if (video.indexOf('ftyp') !== 4 || moov < 8 || moov > mdat || !video.includes('avc1') ||
            (delays && (moof < moov || moof > mdat || !video.subarray(0, 1024).includes('avcC')))) {
            throw new Error('동영상 파일 검증 실패');
        }
        return video;
    } finally {
        await rm(cwd, { recursive: true, force: true });
    }
}

// 운영 서버의 CPU를 다른 요청과 나눠 쓰기 위해 워커마다 한 번에 한 파일만 변환한다.
let next = Promise.resolve();
export function makeVideo(gif: Buffer, delays?: number[]) {
    const result = next.then(() => encode(gif, delays));
    next = result.then(() => {}, () => {});
    return result;
}
