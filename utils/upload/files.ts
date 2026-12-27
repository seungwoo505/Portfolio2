import { join } from 'node:path';
import { lstat, mkdir, mkdtemp, readFile, rename, rm, rmdir, unlink, writeFile } from 'node:fs/promises';
import { filenamePattern } from './content';
import { sha256, type PreparedImage } from './image';
const { uploadImageDir } = require('./paths');

export const mediaRoot = process.env.PORTFOLIO_MEDIA_ROOT || join(uploadImageDir, '.media');

function location(filename: string) {
    if (!filenamePattern.test(filename)) throw new Error('올바르지 않은 이미지 파일명입니다.');
    return join(mediaRoot, filename.slice(0, 64));
}

async function isDirectory(path: string) {
    const entry = await lstat(path).catch(error => {
        if (error.code !== 'ENOENT') throw error;
    });
    if (entry && !entry.isDirectory()) throw new Error('이미지 저장 경로를 확인해 주세요.');
    return Boolean(entry);
}

const originalName = (filename: string) => 'original.' + filename.split('.')[1];
const parts = (filename: string) => [originalName(filename), 'preview.webp', 'original.gif.br', 'motion.mp4', 'stream.mp4'];

async function readPart(dir: string, name: string, digest: string) {
    const path = join(dir, name);
    if (!(await lstat(path)).isFile()) throw new Error('잘못된 이미지 파일입니다.');
    const value = await readFile(path);
    if (sha256(value) !== digest) throw new Error('이미지 무결성 검사에 실패했습니다.');
    return value;
}

export async function verifyFiles(row, previewOnly = false) {
    const dir = location(row.filename);
    if (!await isDirectory(dir)) throw new Error('이미지 파일이 없습니다.');
    const digests = [row.sha256, row.preview_sha256, row.br_sha256, row.video_sha256, row.stream_sha256];
    let result: Buffer;
    for (const [index, part] of parts(row.filename).entries()) {
        if (!digests[index] || (previewOnly && index !== 1)) continue;
        const value = await readPart(dir, part, digests[index]);
        if (index === (previewOnly ? 1 : 0)) result = value;
    }
    return result;
}

export async function streamIntact(row) {
    if (!row.stream_sha256) return false;
    const dir = location(row.filename);
    return await isDirectory(dir) && readPart(dir, 'stream.mp4', row.stream_sha256).then(() => true, () => false);
}

export async function storeStream(filename: string, stream: Buffer) {
    const dir = location(filename);
    if (!await isDirectory(dir)) throw new Error('이미지 파일이 없습니다.');
    const staging = await mkdtemp(join(mediaRoot, '.incoming-'));
    try {
        const path = join(staging, 'stream.mp4');
        const digest = sha256(stream);
        await writeFile(path, stream, { mode: 0o600, flag: 'wx' });
        await readPart(staging, 'stream.mp4', digest);
        await rename(path, join(dir, 'stream.mp4'));
        return digest;
    } finally {
        await rm(staging, { recursive: true, force: true });
    }
}

// 같은 파일에 대한 생성·검사·삭제는 media_files 행 잠금을 획득한 뒤 수행한다.
export async function storeFiles(image: PreparedImage, row) {
    const dir = location(image.filename);
    await mkdir(mediaRoot, { recursive: true, mode: 0o700 });
    const repair = await isDirectory(dir);
    const staging = await mkdtemp(join(mediaRoot, '.incoming-'));
    try {
        const data = [image.original, image.preview, image.compressed, image.video, image.stream];
        for (const [index, name] of parts(image.filename).entries()) {
            if (data[index]) await writeFile(join(staging, name), data[index], { mode: 0o600, flag: 'wx' });
        }
        if (repair) {
            for (const [index, name] of parts(image.filename).entries()) {
                if (data[index]) await rename(join(staging, name), join(dir, name));
            }
        } else {
            await rename(staging, dir);
        }
        await verifyFiles(row);
    } finally {
        await rm(staging, { recursive: true, force: true });
    }
}

export async function removeFiles(filename: string) {
    const dir = location(filename);
    if (!await isDirectory(dir)) return;
    // 사용자 입력을 경로로 사용하지 않고 직접 생성한 파일만 정리한다.
    for (const part of parts(filename)) {
        await unlink(join(dir, part)).catch(error => {
            if (error.code !== 'ENOENT') throw error;
        });
    }
    await rmdir(dir);
}
