const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { parseLog, archive, parseArchive } = require('../scripts/import-visitor-logs');

const line = (ip = '223.130.195.95', id = randomUUID()) =>
    `2026-12-23 09:40:20 INFO request.ok req=${id} method=POST path=/public/posts/%ED%95%9C%EA%B8%80/view?t=123 status=200 duration=3ms ip=${ip}`;

test('조회 성공 요청만 UTC 시각과 공개 경로로 복원하고 표현이 다른 같은 IP를 하나로 묶는다', () => {
    const lines = [line(), line('::ffff:223.130.195.95'), line('2001:4860:4860::8888').replace('/posts/', '/projects/')];
    const rows = parseLog(lines.join('\n'));
    assert.equal(rows.length, 3);
    assert.ok(rows.every(row => row.at === 1798018820));
    assert.equal(rows.filter(row => row.path === '/blog/한글' && row.country === 'KR').length, 2);
    assert.equal(rows.filter(row => row.path === '/projects/한글' && row.country === 'US').length, 1);
    assert.equal(new Set(rows.map(row => row.ipGroup)).size, 2);
    const backup = archive(rows);
    assert.doesNotMatch(backup, /223\.130|2001:4860|ip=|t=123/);
    assert.equal(archive(parseLog(lines.reverse().join('\n'))), backup);
    assert.equal(archive(parseArchive(backup)), backup);
    assert.ok(parseArchive(backup).every(row => row.ip === null));
    assert.throws(() => parseArchive(backup.replace('/blog/', '/admin/')));
    assert.throws(() => parseArchive(backup.replace('1798018820', '1798018821')));
    assert.throws(() => parseArchive(backup.replace('"KR"', '["KR"]')));
    assert.throws(() => parseArchive(backup.replace('"id":', '"ip":"192.0.2.9","id":')));
});

test('복원 범위 밖의 로그·중복 ID·잘못된 값을 한 건이라도 만나면 전체 입력을 거부한다', () => {
    const log = line();
    for (const invalid of [
        '', log + '\n' + log, log.replace('09:40:20', '09:40:21'), log.replace('12-23', '12-14'),
        log.replace('12-23', '11-31'), log.replace('POST', 'GET'), log.replace('status=200', 'status=404'),
        log.replace('/posts/', '/admin/'), log.replace('/view?', '%2Fabc/view?'),
        log.replace('req=', 'fake='), log.replace('/posts/', '/POSTS/'), line('bad-ip'), line('127.0.0.1', 'abc')
    ]) assert.throws(() => parseLog(invalid));
});
