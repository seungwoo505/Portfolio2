const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const { tmpdir, userInfo } = require('node:os');
const { join } = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const { brotliDecompressSync } = require('node:zlib');
const mysql = require('mysql2/promise');
const express = require('express');
const sharp = require('sharp');
const { startRouterServer } = require('../helpers/http-route-server');
const { stubRootModule, createNoopLogger } = require('../helpers/module-loader');

const hash = value => createHash('sha256').update(value).digest('hex');

test('격리 MariaDB에서 관리자 이미지 저장, 공개 상태와 7일 보관을 검증한다', async t => {
    const socketPath = process.env.MEDIA_TEST_SOCKET;
    assert.ok(socketPath, '외부 접속이 차단된 테스트 서버의 MEDIA_TEST_SOCKET을 지정하세요.');
    const options = { socketPath, user: userInfo().username, dateStrings: true };
    const schema = 'media_test_' + randomUUID().replaceAll('-', '');
    const admin = await mysql.createConnection(options);
    let server;
    assert.equal((await admin.query('SELECT @@skip_networking isolated'))[0][0].isolated, 1);
    await admin.query('CREATE DATABASE ' + schema + ' DEFAULT CHARACTER SET utf8mb4');
    const pool = mysql.createPool({ ...options, database: schema, connectionLimit: 6 });
    const root = await fs.mkdtemp(join(tmpdir(), 'portfolio-media-'));
    process.env.PORTFOLIO_MEDIA_ROOT = root;
    t.after(async () => {
        await server?.close();
        await pool.end();
        await admin.query('DROP DATABASE ' + schema);
        await admin.end();
        await fs.rm(root, { recursive: true, force: true });
    });
    for (const name of ['001_schema.sql', '014_managed_images.sql', '014_managed_images.sql',
        '015_media_stream.sql', '015_media_stream.sql']) {
        const ddl = await fs.readFile(require.resolve('../../migrations/' + name), 'utf8');
        for (const sql of ddl.split(';').filter(s => s.trim())) await pool.execute(sql);
    }
    const connection = await pool.getConnection();
    try {
        await require('../../migrations/016_managed_content.ts').up(connection);
        await require('../../migrations/017_public_controls.ts').up(connection);
    } finally {
        connection.release();
    }
    stubRootModule('db.ts', pool);
    stubRootModule('log.ts', new Proxy(createNoopLogger(), {
        get: (logger, key) => key === 'redact' ? value => value : logger[key]
    }));
    stubRootModule(['models', 'admin-activity-logs.ts'], { log: async () => 1 });
    stubRootModule(['models', 'admin-users.ts'], {
        verifyToken: token => ({ id: token, sid: 'test' }),
        getById: async id => ({ id, is_active: true, role: id }),
        assertActiveSession: async () => {},
        hasPermission: async (id, name) => id === 'editor' && name === 'projects.update'
    });
    const source1 = 'https://one.example/cover.gif', source2 = 'https://two.example/image';
    const pixels = 44 * 70 * 3;
    const gif = await sharp(Buffer.concat([Buffer.alloc(pixels, 44), Buffer.alloc(pixels, 176)]),
        { raw: { width: 44, height: 140, pageHeight: 70, channels: 3 } }).gif({ delay: [100, 200] }).toBuffer();
    let downloads = 0;
    stubRootModule(['utils', 'upload', 'remote.ts'], {
        async downloadImage(source) {
            downloads++;
            if (![source1, source2].includes(source)) throw require('../../utils/upload/image').imageError('다운로드 실패');
            return { body: gif, mime: 'image/gif' };
        }
    });
    const app = express();
    app.use(express.json());
    app.use(require('../../middleware/request-timeout').requestTimeoutMiddleware);
    app.use('/admin', require('../../routes/admin'));
    app.use('/public', require('../../middleware/maintenance').maintenance, require('../../routes/public'));
    server = await startRouterServer(app);
    const request = async (path, method = 'GET', payload, role = 'super_admin', expected = 200) => {
        const file = payload instanceof FormData;
        const res = await fetch(server.baseUrl + path, { method, headers: {
            ...role && { Authorization: 'Bearer ' + role },
            ...!file && { 'Content-Type': 'application/json' }
        }, body: file ? payload : JSON.stringify(payload) });
        const text = await res.text();
        assert.equal(res.status, expected, method + ' ' + path + ' ' + text.slice(0, 180));
        return JSON.parse(text).data;
    };
    const upload = (content, role, code) => {
        const body = new FormData();
        body.append('image', new Blob([content], { type: 'image/gif' }), '사진.gif');
        return request('/admin/upload/image', 'POST', body, role, code);
    };
    const query = async (sql, params = []) => (await pool.execute(sql, params))[0];
    const first = async (sql, params) => (await query(sql, params))[0];
    const filename = hash(gif) + '-p.gif';
    const url = 'https://noonday.io/api/media/' + filename;
    const dir = join(root, hash(gif));
    const metadata = code => request('/public/media/' + filename, 'GET', undefined, null, code);
    await t.test('빈 설치는 기존 사이트의 메일 수신 주소와 기술 별칭을 자동으로 활성화하지 않는다', async () => {
        const settings = await request('/admin/settings?defaults=1');
        assert.equal(settings.mail_settings, undefined);
        assert.equal(settings.technology_aliases, undefined);
        assert.equal(settings.page_content, undefined);
    });
    const { cleanupImages } = require('../../models/media-cleanup');
    const file = () => first('SELECT * FROM media_files WHERE filename = ?', [filename]);
    await t.test('인증·권한·바이트 경계·실제 이미지 형식 및 직접 업로드 중복', async () => {
        await upload(gif, null, 401);
        await upload(gif, 'editor', 403);
        await upload(Buffer.from('invalid'), 'super_admin', 400);
        const max = 20 * 1024 * 1024;
        await upload(Buffer.alloc(max + 1), 'super_admin', 413);
        const large = Buffer.concat([gif, Buffer.alloc(max - gif.length)]);
        assert.equal((await upload(large)).sha256, hash(large));
        const uploads = await Promise.all([upload(gif), upload(gif)]);
        assert.deepEqual(uploads.map(x => x.url), [url, url]);
        assert.ok((await file()).unused_since);
        assert.deepEqual(await fs.readFile(join(dir, 'original.gif')), gif);
        assert.deepEqual(brotliDecompressSync(await fs.readFile(join(dir, 'original.gif.br'))), gif);
        assert.equal((await sharp(join(dir, 'preview.webp')).metadata()).format, 'webp');
        const mp4 = await fs.readFile(join(dir, 'motion.mp4'));
        assert.equal((await file()).video_sha256, hash(mp4));
        assert.ok(mp4.includes('avc1'));
        const stream = await fs.readFile(join(dir, 'stream.mp4'));
        assert.ok(stream.includes('moof'));
        assert.equal((await file()).stream_sha256, hash(stream));
        assert.equal((await fs.readdir(dir)).length, 5);
        await metadata(404);
        const preview = '/admin/upload/image/' + filename + '/preview';
        await request(preview, 'GET', undefined, null, 401);
        await request(preview, 'GET', undefined, 'editor', 403);
        assert.match((await request(preview)).preview, /^data:image\/webp;base64,/);
    });
    await t.test('구버전과 손상된 조각 영상은 해당 파일만 복구하고 재등록과 동시 보정은 한 번만 처리한다', async () => {
        const { ensureStream } = require('../../models/media');
        const path = join(dir, 'stream.mp4');
        const before = await file();
        const state = async () => Promise.all(['original.gif', 'original.gif.br', 'preview.webp', 'motion.mp4']
            .map(async name => (await fs.stat(join(dir, name), { bigint: true })).ino));
        const keep = await state();
        await query('UPDATE media_files SET stream_sha256 = NULL WHERE filename = ?', [filename]);
        await fs.unlink(path);
        const results = await Promise.all([ensureStream(filename), ensureStream(filename)]);
        assert.equal(results.filter(Boolean).length, 1);
        assert.deepEqual(await file(), before);
        await fs.writeFile(path, '손상');
        await Promise.all([upload(gif), upload(gif)]);
        assert.equal(hash(await fs.readFile(path)), before.stream_sha256);
        const identity = (await fs.stat(path, { bigint: true })).ino;
        await upload(gif);
        assert.equal((await fs.stat(path, { bigint: true })).ino, identity);
        assert.deepEqual(await state(), keep);
        await metadata(404);
    });
    let id;
    const project = '/admin/projects/slug/media-project';
    await t.test('표지, 갤러리, 본문은 자체 주소만 저장하고 저장 실패 시 이전 상태를 보존한다', async () => {
        const input = { title: 'media project', meta_title: '내 검색 제목', slug: 'media-project', description: '설명', featured_image: source1,
            images: [{ image_url: source2, alt_text: '두 번째 사진' }, { image_url: url, alt_text: '직접' }],
            content_html: '<img src="' + source2 + '">', is_published: true };
        const row = await request('/admin/projects', 'POST', input, 'super_admin', 201);
        id = row.id;
        assert.equal(downloads, 2);
        assert.equal(row.featured_image, url);
        assert.equal(row.content_html, '<img src="' + url + '">');
        assert.deepEqual(row.images.map(image => image.image_url), [url, url]);
        assert.equal((await file()).unused_since, null);
        assert.equal((await metadata(200)).filename, filename);
        assert.equal((await metadata(200)).stream_sha256, hash(await fs.readFile(join(dir, 'stream.mp4'))));
        const detail = await request('/public/projects/media-project?projection=detail');
        assert.equal(detail.meta_title, '내 검색 제목');
        await query("INSERT INTO tags (name, slug, type) VALUES ('공개 프로젝트', 'project-tag', 'project')");
        await query("INSERT INTO tag_usage (tag_id, content_type, content_id) SELECT id, 'project', ? FROM tags WHERE slug = 'project-tag'", [id]);
        const tags = () => request('/public/tags');
        assert.equal((await tags())[0].usage_count, 1);
        const publish = value => request('/admin/settings', 'PUT', { settings: { enable_projects: { value, type: 'boolean' } } });
        await publish(false);
        assert.deepEqual(await tags(), []);
        await metadata(404);
        assert.deepEqual(await request('/public/projects?limit=1'), []);
        await request('/public/projects/media-project', 'GET', undefined, null, 404);
        assert.equal((await request(project)).title, input.title);
        await request('/admin/settings', 'PUT', { settings: { site_logo: { value: url, is_public: true } } });
        await metadata(200);
        await request('/admin/settings', 'PUT', { settings: { site_logo: { value: '', is_public: true } } });
        await metadata(404);
        await publish(true);
        assert.equal((await request('/public/tags?type=project&popular=true'))[0].usage_count, 1);
        await metadata(200);
        await request(project, 'PUT', { meta_title: '수정 제목' });
        assert.equal((await request(project)).meta_title, '수정 제목');
        await request(project, 'PUT', { meta_title: 'a'.repeat(301) }, 'super_admin', 400);
        await request(project, 'PUT', { meta_title: null });
        assert.equal((await request(project)).meta_title, null);
        assert.equal(detail.featured_image_bytes, gif.length);
        assert.deepEqual(detail.images.map(image => image.image_url), [url, url]);
        assert.ok(!JSON.stringify(detail).includes('.example'));
        assert.ok(!JSON.stringify(await request(project)).includes('.example'));
        await request(project, 'PUT', { featured_image: url, images: row.images, content_html: row.content_html });
        assert.equal(downloads, 2);
        await request(project, 'PUT', { title: '실패', featured_image: source2 }, 'editor', 403);
        await request(project, 'PUT', { title: '실패', images: [{ image_url: 'https://broken.example/none' }] }, 'super_admin', 400);
        await request(project, 'PUT', { title: '실패', featured_image: url.replace(hash(gif), '0'.repeat(64)) }, 'super_admin', 400);
        assert.equal((await request(project)).title, input.title);
        assert.ok(!JSON.stringify(await query('SELECT * FROM media_usage')).includes('.example'));
        const legacy = hash(gif) + '.gif';
        const cover = '/public/projects/covers/' + legacy;
        await request(cover, 'GET', undefined, null, 404);
        await request(project, 'PUT', { legacy_cover_file: legacy });
        assert.deepEqual(await request(cover), { file: filename });
        await request(project, 'PUT', { featured_image: null });
        await request(cover, 'GET', undefined, null, 404);
        await request(project, 'PUT', { featured_image: url, is_published: false });
        await request(cover, 'GET', undefined, null, 404);
        await metadata(404);
    });
    await t.test('관리자 정책은 새 업로드와 외부 이미지에 적용하고 두 테마의 기존 이미지는 유지한다', async () => {
        const set = settings => request('/admin/settings', 'PUT', { settings });
        await request('/admin/upload/policy', 'GET', undefined, 'editor', 403);
        await set({ hero_image_light: { value: url }, hero_image_dark: { value: url } });
        await metadata(200);
        await set({ upload_max_mib: { value: 1 }, allowed_file_types: { value: ['png'] } });
        assert.deepEqual(await request('/admin/upload/policy'), { maxBytes: 1048576, formats: ['png'] });
        await upload(gif, 'super_admin', 400);
        await request('/admin/settings', 'PUT', { settings: { hero_image_light: { value: source1 } } }, 'super_admin', 400);
        const settings = await request('/public/settings');
        assert.equal(settings.hero_image_light, url);
        assert.equal(settings.hero_image_dark, url);
        assert.equal(settings.upload_max_mib, undefined);
        assert.equal(settings.mail_settings, undefined);
        await set({ hero_image_light: { value: '' } });
        await metadata(200);
        await set({ hero_image_dark: { value: '' }, allowed_file_types: { value: ['gif', 'png'] } });
        await metadata(404);
        await upload(Buffer.alloc(1048577), 'super_admin', 413);
        await set({ upload_max_mib: { value: 20 } });
    });
    await t.test('동시에 갤러리와 본문을 편집해도 마지막 참조가 정확히 남는다', async () => {
        const large = (await first('SELECT filename FROM media_files WHERE filename != ?', [filename])).filename;
        const second = 'https://noonday.io/api/media/' + large;
        const owner = await pool.getConnection();
        await owner.beginTransaction();
        let update;
        try {
            await owner.execute('SELECT id FROM projects WHERE id = ? FOR UPDATE', [id]);
            await owner.execute('INSERT INTO project_images (project_id, image_url, display_order) VALUES (?, ?, 3)', [id, second]);
            const { syncImages } = require('../../models/media');
            await syncImages(owner, 'project', id, { featured_image: url, images: [{ image_url: second }] });
            update = request(project, 'PUT', { slug: 'media-project', content: '동시 수정' });
            await new Promise(resolve => setTimeout(resolve, 120));
            await owner.commit();
        } finally {
            await owner.rollback();
            owner.release();
        }
        const saved = await update;
        const assets = await query("SELECT filename FROM media_usage WHERE owner_type = 'project' AND owner_key = ?", [String(id)]);
        assert.ok(saved.images.some(image => image.image_url === second));
        assert.deepEqual(assets.map(item => item.filename).sort(), [filename, large].sort());
        await request(project, 'PUT', { images: [{ image_url: url }] });
        assert.ok((await first('SELECT unused_since FROM media_files WHERE filename = ?', [large])).unused_since);
    });
    await t.test('다른 초안과 프로필 및 설정이 있으면 유지하고 마지막 게시글 삭제로 보관을 시작한다', async () => {
        const blog = await request('/admin/blog/posts', 'POST', { title: 'blog', slug: 'blog', content: '![그림](' + url + ')', is_published: false }, 'super_admin', 201);
        assert.ok(blog.id);
        await request(project, 'DELETE');
        assert.equal((await file()).unused_since, null);
        await metadata(404);
        await request('/admin/personal-info', 'PUT', { name: '김', avatar_url: source2 });
        await metadata(200);
        await request('/admin/settings', 'PUT', { settings: { site_logo: { value: source1, is_public: true } } });
        await request('/admin/personal-info', 'PUT', { avatar_url: '' });
        await metadata(200);
        await request('/admin/settings', 'PUT', { settings: { site_logo: { value: '', is_public: true } } });
        await metadata(404);
        assert.equal((await file()).unused_since, null);
        await request('/admin/blog/posts/slug/blog', 'DELETE');
        assert.ok((await file()).unused_since);
    });
    await t.test('7일 직전, 재사용과 실제 콘텐츠 재검사, 7일 경과 후 파생 파일을 함께 정리한다', async () => {
        const advance = age => query('UPDATE media_files SET unused_since = UTC_TIMESTAMP(6) - INTERVAL ? SECOND WHERE filename = ?', [age, filename]);
        await advance(604799);
        assert.equal(await cleanupImages(), 0);
        assert.ok(await fs.stat(join(dir, 'stream.mp4')));
        await request('/admin/personal-info', 'PUT', { avatar_url: url });
        assert.equal((await file()).unused_since, null);
        await request('/admin/personal-info', 'PUT', { avatar_url: '' });
        assert.equal(await cleanupImages(), 0);
        await advance(604800);
        await query('UPDATE personal_info SET avatar_url = ?', [url]);
        assert.equal(await cleanupImages(), 0);
        await request('/admin/personal-info', 'PUT', { avatar_url: url });
        await request('/admin/personal-info', 'PUT', { avatar_url: '' });
        await advance(604800);
        assert.equal((await Promise.all([cleanupImages(), cleanupImages()])).reduce((a, b) => a + b), 1);
        assert.equal(await file(), undefined);
        await assert.rejects(fs.access(dir), { code: 'ENOENT' });
    });
});
