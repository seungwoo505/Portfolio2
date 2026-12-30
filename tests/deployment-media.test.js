
const test = require('node:test');
const assert = require('node:assert/strict');
const { stubRootModule } = require('./helpers/module-loader');

process.env.PUBLIC_SITE_URL = 'https://site.example.org';
process.env.PUBLIC_API_URL = 'https://api.example.org';
process.env.LEGACY_MEDIA_ORIGINS = 'https://old.example.org';
const { mediaFilename, mediaUrl, rewriteImages, referencedFiles } = require('../utils/upload/content');
const { downloadImage } = require('../utils/upload/remote');
const file = 'a'.repeat(64) + '.gif';
const next = process.env.PUBLIC_SITE_URL + '/api/media/' + file;
const previous = process.env.LEGACY_MEDIA_ORIGINS + '/api/media/' + file;

test('관리 이미지는 등록한 예전 주소만 인식하고 저장할 때 현재 공개 원본으로 바꾼다', async () => {
    assert.equal(mediaUrl(file), next);
    assert.equal(mediaFilename(previous), file);
    assert.equal(mediaFilename(previous.replace('old.example.org', 'old.example.org.bad.invalid')), undefined);
    assert.deepEqual([...referencedFiles('project', { featured_image: previous })], [file]);
    const result = await rewriteImages('project', { featured_image: previous }, () => assert.fail('원격 요청'));
    assert.equal(result.featured_image, next);
    let queries = 0;
    for (const url of [next, previous, process.env.PUBLIC_API_URL + '/cover']) {
        await assert.rejects(downloadImage(url, { lookup: async () => { queries++; return []; } }));
    }
    assert.equal(queries, 0);
});

test('표지 크기와 이전 GIF 조회는 등록 원본 URL을 매개변수로 전달한다', async () => {
    const calls = [];
    stubRootModule(['models', 'projects', 'common.ts'], {
        executeQuerySingle: async (sql, args) => { calls.push({ sql, args }); return null; }
    });
    const projects = require('../models/projects/detail');
    await projects.getBySlug('demo', true);
    await projects.getLegacyCover(file);
    for (const { sql, args } of calls) {
        assert.doesNotMatch(sql, /https?:\/\//);
        assert.equal((sql.match(/\?/g) || []).length, args.length);
        for (const origin of [process.env.PUBLIC_SITE_URL, process.env.LEGACY_MEDIA_ORIGINS]) {
            assert.ok(args.some(value => value.startsWith(origin + '/api/media/')));
        }
    }
});
