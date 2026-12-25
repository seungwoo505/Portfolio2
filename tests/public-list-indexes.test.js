const test = require('node:test');
const assert = require('node:assert/strict');
const { up } = require('../migrations/013_public_list_indexes.ts');

function fixture(keys, column = []) {
    const changes = [];
    const connection = { async execute(sql) {
        if (sql.includes('information_schema.STATISTICS')) return [keys];
        if (sql.includes('information_schema.COLUMNS')) return [column];
        assert.match(sql, /^ALTER TABLE/);
        changes.push(sql);
        return [{}];
    } };
    return { changes, connection };
}

test('이전 인덱스 이름이 달라도 같은 열 순서면 유지하고 단일 slug 고유 키가 있을 때만 중복을 정리한다', async () => {
    const instance = fixture([
        { tbl: 'blog_posts', idx: 'unique_slug', cols: 'slug', non_unique: 0 },
        { tbl: 'blog_posts', idx: 'idx_slug', cols: 'slug', non_unique: 1 },
        { tbl: 'blog_posts', idx: 'different', cols: 'is_published,is_featured,published_at,id', non_unique: 1 },
        { tbl: 'projects', idx: 'idx_slug', cols: 'slug', non_unique: 1 },
        { tbl: 'projects', idx: 'composite', cols: 'slug,id', non_unique: 0 },
    ]);
    await up(instance.connection);
    const ddl = instance.changes.join('\n').replaceAll('\x60', '');
    assert.match(ddl, /TIMESTAMPDIFF\(SECOND, '1970-01-01 09:00:00', published_at\)/);
    assert.match(ddl, /UNIX_TIMESTAMP\(created_at\)/);
    assert.match(ddl, /VIRTUAL INVISIBLE/);
    assert.match(ddl, /ALTER TABLE blog_posts .*DROP INDEX idx_slug/);
    assert.doesNotMatch(ddl, /DROP INDEX unique_slug|ALTER TABLE projects .*DROP INDEX|ADD INDEX idx_blog_posts_public /);
    assert.match(ddl, /ADD INDEX idx_projects_date /);
    assert.match(ddl, /ADD INDEX idx_admin_activity_logs_resource_created /);
});

test('같은 이름으로 다른 열이 있으면 인덱스 작업을 시작하지 않는다', async () => {
    const f = fixture([], [{ extra: '', expression: '' }]);
    await assert.rejects(up(f.connection), /public_sort_time/);
    assert.equal(f.changes.length, 0);
});
