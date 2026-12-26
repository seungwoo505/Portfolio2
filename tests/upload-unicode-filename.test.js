const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { createHash } = require('node:crypto');
const { startRouterServer } = require('./helpers/http-route-server');
const { clearRootModules, createNoopLogger, stubRootModule } = require('./helpers/module-loader');

const modulePaths = [
    ['models', 'media.ts'], ['routes', 'admin', 'uploads.ts'], ['routes', 'admin', 'uploads', 'images.ts'],
    ['routes', 'admin', 'common.ts'], ['middleware', 'auth.ts'], ['log.ts'],
    ['utils', 'upload.ts'], ['utils', 'upload', 'index.ts'], ['utils', 'upload', 'storage.ts']
];

const startUploads = async (t, types = null) => {
    stubRootModule(['models', 'site-settings.ts'], { getValue: async key => key === 'allowed_file_types' ? types : null });
    clearRootModules(modulePaths);
    t.after(() => clearRootModules(modulePaths));
    const logger = createNoopLogger();
    stubRootModule(['log.ts'], logger);
    stubRootModule(['routes', 'admin', 'common.ts'], {
        logger, verboseDebug: () => {}, buildErrorLog: error => ({ error: error.message })
    });
    const pass = (_req, _res, next) => next();
    stubRootModule(['middleware', 'auth.ts'], {
        authenticateToken: pass, requirePermission: () => pass, logActivity: () => pass
    });
    const files = new Map();
    stubRootModule(['models', 'media.ts'], {
        async registerImage({ filename, original }) {
            files.set(filename, original);
            return { url: 'https://noonday.io/api/media/' + filename, filename, size: original.length };
        }
    });
    const server = await startRouterServer(require('../routes/admin/uploads.ts'));
    t.after(server.close);
    return { ...server, files };
};

const postImage = async (server, filename, type) => {
    const form = new FormData();
    const image = sharp({ create: { width: 3, height: 1, channels: 3, background: 'blue' } });
    const bytes = await (type === 'image/jpeg' ? image.jpeg() : image.png()).toBuffer();
    form.append('image', new Blob([bytes], { type }), filename);
    const response = await fetch(server.baseUrl + '/upload/image', { method: 'POST', body: form });
    return { status: response.status, body: await response.json(), bytes };
};

test('관리자가 제외한 형식은 파일을 쓰기 전 거부하고 JPEG는 jpg와 jpeg를 허용한다', async t => {
    const server = await startUploads(t, ['jpeg']);
    assert.equal((await postImage(server, '제한.png', 'image/png')).status, 400);
    assert.equal(server.files.size, 0);
    for (const ext of ['jpg', 'jpeg']) {
        assert.equal((await postImage(server, '허용.' + ext, 'image/jpeg')).status, 200);
    }
});

for (const filename of ['프로필.png', 'profile.png']) {
    test(`관리자 FormData 업로드에서 ${filename} 원본명은 보존하고 저장명은 해시를 사용한다`, async t => {
        const server = await startUploads(t);
        const result = await postImage(server, filename, 'image/png');
        assert.equal(result.status, 200);
        assert.equal(result.body.success, true);
        assert.equal(result.body.data.originalName, filename);
        const stored = createHash('sha256').update(result.bytes).digest('hex') + '.png';
        assert.equal(result.body.data.filename, stored);
        assert.equal(result.body.data.size, result.bytes.length);
        assert.equal(result.body.data.url, 'https://noonday.io/api/media/' + stored);
        assert.deepEqual(server.files.get(stored), result.bytes);
    });
}

for (const { filename, type, message } of [
    { filename: '프로필.jpg', type: 'image/png', message: '이미지 MIME 타입과 파일 확장자가 일치하지 않습니다.' },
    { filename: '프로필.svg', type: 'image/svg+xml', message: '지원되지 않는 이미지 형식입니다.' }
]) {
    test(`한글 FormData 업로드도 ${filename} MIME·확장자 오류를 400으로 반환한다`, async t => {
        const server = await startUploads(t);
        const result = await postImage(server, filename, type);
        assert.equal(result.status, 400);
        assert.deepEqual(result.body, { success: false, message });
        assert.equal(server.files.size, 0);
    });
}
