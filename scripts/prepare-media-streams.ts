import { ensureStream } from '../models/media';
const db = require('../db');

async function run() {
    const apply = process.argv.includes('--apply');
    const [rows] = await db.execute('SELECT filename, stream_sha256 FROM media_files WHERE video_sha256 IS NOT NULL ORDER BY filename');
    let created = 0;
    if (apply) {
        for (const row of rows) {
            if (await ensureStream(row.filename)) created++;
        }
    }
    console.log(JSON.stringify({ apply, total: rows.length, missingBefore: rows.filter(row => !row.stream_sha256).length, created }));
}

run().catch(() => {
    console.error('경량 영상 검증이나 준비에 실패했습니다. 원본과 기존 영상의 상태를 확인해 주세요.');
    process.exitCode = 1;
}).finally(() => db.end());
