const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const { brotliDecompressSync } = require('node:zlib');
const { createHash } = require('node:crypto');
const { prepareImage, inspectImage } = require('../utils/upload/image');
const { isPublicAddress, downloadImage } = require('../utils/upload/remote');
const { rewriteImages, referencedFiles } = require('../utils/upload/content');
const file = 'a'.repeat(64) + '-p.gif';
const src = 'https://noonday.io/api/media/' + file;
test('상세 로그가 켜져 있어도 관리자 이미지 입력 내용을 로그에 저장하지 않는다', () => {
    const { canLogBody } = require('../logger/request-meta');
    for (const path of ['projects', 'blog/posts/slug/a', 'upload/image?managed=1', 'settings', 'personal-info']) {
        assert.equal(canLogBody({ method: 'PUT', originalUrl: '/admin/' + path }), false);
    }
});

const external = 'https://images.example/cover?size=1&raw=true';

test('원본의 모든 바이트를 유지하고 첫 프레임과 전송용 압축본을 구분한다', async () => {
    for (const format of ['jpeg', 'webp', 'gif', 'png']) {
        const raw = await sharp({ create: { width: 80, height: 120, channels: 3, background: 'teal' } })[format]().toBuffer();
        const data = await prepareImage(await inspectImage(raw, 'image/' + format));
        const sha = createHash('sha256').update(raw).digest('hex');
        assert.equal(data.sha, sha);
        assert.equal(data.filename, sha + '-p.' + (format === 'jpeg' ? 'jpg' : format));
        assert.deepEqual(raw, data.original);
        assert.equal((await sharp(data.preview).metadata()).format, 'webp');
        assert.equal(data.stream, undefined);
        if (format === 'gif') assert.deepEqual(brotliDecompressSync(data.compressed), raw);
        else assert.equal(data.compressed, undefined);
    }
});

test('위장 파일, 형식 불일치, 허용 목록 밖의 파일과 용량 초과를 거부한다', async () => {
    const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: 'blue' } }).png().toBuffer();
    await assert.rejects(inspectImage(Buffer.from('<svg/>'), 'image/png'), { statusCode: 400 });
    await assert.rejects(inspectImage(png, 'image/gif'), { statusCode: 400 });
    await assert.rejects(inspectImage(png, 'image/png', ['jpeg']), { statusCode: 400 });
    await assert.rejects(inspectImage(Buffer.alloc(20 * 1024 * 1024 + 1), 'image/png'), { statusCode: 413 });
});

test('직접 주소와 각 리다이렉트의 DNS 응답을 전부 검증하고 연결 IP를 고정한다', async () => {
    for (const v of ['127.0.0.1', '10.0.0.7', '169.254.169.254', '::1', '::ffff:192.168.0.1', 'fc00::1', 'fe80::1', '100.64.1.1', '2001:db8::1', '64:ff9b::a00:1', '0.0.0.0']) assert.equal(isPublicAddress(v), false, v);
    const remote = { address: '1.1.1.1', family: 4 };
    const internal = { address: '127.0.0.1', family: 4 };
    let count = 0;
    const lookup = async host => host === 'images.example' ? [remote] : [remote, internal];
    const read = async (url, ip) => {
        count++;
        assert.equal(ip.address, remote.address);
        return { redirect: 'https://other.example/next.png' };
    };
    for (const url of ['http://images.example/a', 'https://images.example:3000/a', 'https://user@images.example/a', 'file:///image', 'https://[::1]/image', 'https://other.example/a']) {
        await assert.rejects(downloadImage(url, { lookup, read }), { statusCode: 400 });
    }
    assert.equal(count, 0);
    await assert.rejects(downloadImage(external, { lookup, read }), { statusCode: 400 });
    assert.equal(count, 1);
});

test('이미지 필드와 실제 본문 이미지에만 적용하고 코드·링크·원본 객체는 그대로 둔다', async () => {
    const input = {
        thumbnail_image: external, featured_image: external, github_url: external, images: [{ image_url: external, alt_text: '그림' }],
        content: '[링크](' + external + ')\n![사진](' + external + ' "제목")\n' + '\x60![코드](' + external + ')\x60',
        content_html: '<a href="' + external + '"><img alt="사진" src="' + external.replace('&', '&amp;') + '"></a><pre><code>&lt;img src="a"&gt;</code></pre>',
        content_json: [{ type: 'image', props: { url: external } }, { type: 'link', href: external }]
    };
    const calls = [];
    const output = await rewriteImages('project', input, async value => { calls.push(value); return src; });
    assert.deepEqual(calls, [external]);
    assert.equal(output.content_html, input.content_html.replace(external.replace('&', '&amp;'), src));
    assert.equal(output.content_json[0].props.url, src);
    assert.equal(output.content_json[1].href, external);
    assert.equal(input.content_json[0].props.url, external);
    assert.equal(output.images[0].image_url, src);
    assert.equal(output.github_url, external);
    assert.equal(output.content, input.content.replace('![사진](' + external, '![사진](' + src));
    assert.equal(output.thumbnail_image, src);
    assert.equal(output.featured_image, src);
    assert.deepEqual([...referencedFiles('project', output)], [file]);
    assert.deepEqual(await rewriteImages('project', output, async () => assert.fail()), output);
    assert.deepEqual([...referencedFiles('blog', { content_html: '<a href="' + src + '">링크</a>' })], []);
});

test('프로필과 사이트 이미지 URL만 변환하고 부분 실패하면 입력을 보존한다', async () => {
    const profile = { avatar_url: external, resume_url: external };
    assert.deepEqual(await rewriteImages('profile', profile, async () => src), { ...profile, avatar_url: src });
    const settings = { personal_avatar_url: { value: external }, intro_avatar_url: { value: external }, site_logo: { value: external }, favicon: { value: '/favicon.svg' }, og_image: { value: external }, site_url: { value: external } };
    const edited = await rewriteImages('settings', settings, async () => src);
    assert.equal(edited.site_logo.value, src);
    assert.equal(edited.personal_avatar_url.value, src);
    assert.equal(edited.intro_avatar_url.value, src);
    assert.equal(edited.og_image.value, src);
    assert.equal(edited.favicon.value, '/favicon.svg');
    assert.equal(edited.site_url.value, external);
    const input = { featured_image: external, images: [{ image_url: external + '2' }] };
    await assert.rejects(rewriteImages('project', input, async url => url === external ? src : Promise.reject(new Error('실패'))));
    assert.equal(input.featured_image, external);
});

test('BlockNote의 두 이미지 속성과 전용 참조 정의에 외부 URL을 남기지 않는다', async () => {
    const collect = [];
    const output = await rewriteImages('blog', {
        content_html: '<img src="' + external + '" data-url="' + external + '">',
        content: '![사진][img]\n![같은 사진][img]\n\n[img]: ' + external + ' "설명"'
    }, async url => { collect.push(url); return src; });
    assert.deepEqual(collect, [external]);
    assert.equal(output.content_html, '<img src="' + src + '" data-url="' + src + '">');
    assert.equal(output.content, '![사진][img]\n![같은 사진][img]\n\n[img]: ' + src + ' "설명"');
    const shared = '[글][a] ![사진][a]\n\n[a]: ' + external;
    const links = await rewriteImages('blog', { content: shared }, async () => src);
    assert.equal(links.content, '[글][a] ![사진](' + src + ')\n\n[a]: ' + external);
});

test('srcset의 공백과 쉼표가 있는 주소를 구분하고 각 후보의 사용처를 추적한다', async () => {
    const first = 'https://images.example/fit,480.png';
    const second = 'https://images.example/fit,960.png';
    const target = 'https://noonday.io/api/media/' + 'b'.repeat(64) + '.png';
    const html = '<picture><source srcset="  ' + first + ' 480w,\n' + second + ' 960w">' +
        '<img srcset="' + first + ', ' + second + ' 2x" src="/images/photo.png"></picture>';
    const input = { content_html: html + '<a href="' + first + '">참조</a>' };
    const calls = [];
    const result = await rewriteImages('blog', input, async url => {
        calls.push(url);
        return url === first ? src : target;
    });
    assert.deepEqual(calls.sort(), [first, second]);
    assert.equal(result.content_html, html.replaceAll(first, src).replaceAll(second, target) +
        '<a href="' + first + '">참조</a>');
    assert.deepEqual(referencedFiles('blog', result), new Set([file, target.split('/').pop()]));
    await rewriteImages('blog', result, () => assert.fail('자체 주소는 다시 받지 않는다'));
});


test('애니메이션은 원본을 수정하지 않고 음성 없는 빠른 시작 MP4로도 저장한다', {
    skip: !process.env.FFMPEG_PATH && require('node:child_process').spawnSync('ffmpeg', ['-version']).status !== 0
}, async () => {
    const gif = await sharp(Buffer.concat([Buffer.alloc(768, 55), Buffer.alloc(768, 211)]),
        { raw: { width: 16, height: 32, pageHeight: 16, channels: 3 } }).gif({ delay: [80, 100] }).toBuffer();
    const original = Buffer.from(gif);
    const image = await prepareImage(await inspectImage(gif, 'image/gif'));
    assert.deepEqual(image.original, original);
    assert.deepEqual(brotliDecompressSync(image.compressed), original);
    assert.equal(image.video.indexOf('ftyp'), 4);
    assert.ok(image.video.indexOf('moov') > 4 && image.video.indexOf('moov') < image.video.indexOf('mdat'));
    assert.ok(image.video.includes('avc1'));
    assert.equal(image.video.includes('soun'), false);
    assert.equal(image.video.includes('moof'), false);
    assert.equal(image.stream.indexOf('ftyp'), 4);
    assert.ok(image.stream.indexOf('moov') < image.stream.indexOf('moof'));
    assert.ok(image.stream.indexOf('moof') < image.stream.indexOf('mdat'));
    assert.ok(image.stream.subarray(0, 1024).includes('avcC'));
    assert.equal(image.stream.includes('soun'), false);
});

test('이미지로 시작하는 본문에서 자동으로 만든 요약·검색용 텍스트에 다운로드 주소를 남기지 않는다', async () => {
    const url = external + '&id=' + '1'.repeat(540);
    const content = '![사진](' + url + ')\n내용';
    const input = {
        content, content_text: content, description: content.slice(0, 500),
        excerpt: content.slice(0, 220), meta_description: content.slice(0, 160),
        content_json: [{ type: 'image', props: { url, name: url } }]
    };
    const result = await rewriteImages('project', input, async () => src);
    assert.ok(!JSON.stringify(result).includes('images.example'));
    assert.equal(result.content, '![사진](' + src + ')\n내용');
    assert.equal(result.content_json[0].props.url, src);
    const link = '[다운로드](' + url + ')';
    const explicit = await rewriteImages('project', { content, description: link, github_url: url }, async () => src);
    assert.equal(explicit.description, link);
    assert.equal(explicit.github_url, url);
});

test('일시적인 외부 주소에만 긴 URL을 허용하고 저장하지 못하는 로컬 경로는 거절한다', async () => {
    const { imageInputLimit } = require('../utils/upload/content');
    assert.equal(imageInputLimit('https://images.example/a.png?x=' + 'a'.repeat(700), 255), 4096);
    assert.equal(imageInputLimit('https://noonday.io/' + 'a'.repeat(700), 500), 500);
    assert.equal(imageInputLimit('a'.repeat(700), 500), 500);
    await assert.rejects(rewriteImages('project', { images: [{ image_url: '/images/' + 'a'.repeat(510) }] }, async () => src), { statusCode: 400 });
});
