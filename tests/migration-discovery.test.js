const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');
const { stubRootModule, createNoopLogger, rootDir } = require('./helpers/module-loader');

stubRootModule(['log.ts'], createNoopLogger());
const { runMigration } = require('../migrations/init.ts');
const migrationNames = [
    '001_schema.sql', '002_seed_admin.ts', '003_admin_sessions.sql',
    '004_blog_block_content.ts', '005_project_block_content.ts', '006_experience_achievements.ts',
    '007_open_source_contributions.ts', '008_seed_node_contribution.ts', '009_site_features.sql',
    '010_text_storage.ts', '011_visitor_stats.sql', '012_visitor_log_history.sql', '013_public_list_indexes.ts',
    '014_managed_images.sql', '015_media_stream.sql', '016_managed_content.ts', '017_public_controls.ts', '018_project_on_hold.ts'
];

const createFixture = (t, { applied = [], failSql, columns = [], duplicate = false, hasHistoryTable = false } = {}) => {
    const names = new Set(applied);
    const statements = [];
    const recorded = [];
    let closed = 0;
    const connection = {
        async query(sql) { return this.execute(sql); },
        async beginTransaction() {},
        async commit() {},
        async rollback() {},
        async execute(sql, params = []) {
            const normalized = sql.replace(/\s+/g, ' ').trim();
            statements.push({ sql: normalized, params });
            if (normalized.startsWith('SELECT id FROM schema_migrations')) {
                return [params.some(name => names.has(name)) ? [{ id: 1 }] : []];
            }
            if (normalized.includes('FROM information_schema.TABLES')) return [hasHistoryTable ? [{ present: 1 }] : []];
            if (normalized === "SHOW FULL COLUMNS FROM projects WHERE Field = 'status'") return [[{ Type: 'varchar(50)' }]];
            if (normalized.includes('FROM information_schema.COLUMNS')) return [columns];
            if (duplicate && normalized.includes('HAVING COUNT(*) > 1')) return [[{ conflict: 1 }]];
            if (failSql && normalized.includes(failSql)) throw new Error('migration failed');
            if (normalized.startsWith('INSERT INTO schema_migrations')) {
                assert.equal(names.has(params[0]), false, '같은 이름을 두 번 기록하면 안 된다');
                names.add(params[0]);
                recorded.push(params[0]);
            }
            return [normalized.startsWith('SELECT') ? [] : { affectedRows: 1, insertId: 1 }];
        },
        async end() { closed += 1; }
    };
    t.mock.method(mysql, 'createConnection', async () => connection);
    for (const [key, value] of Object.entries({
        ADMIN_BOOTSTRAP_USERNAME: 'migration-test-admin',
        ADMIN_BOOTSTRAP_EMAIL: 'migration@example.test',
        ADMIN_BOOTSTRAP_PASSWORD: 'migration-test-password'
    })) {
        const previous = process.env[key];
        process.env[key] = value;
        t.after(() => {
            if (previous === undefined) delete process.env[key];
            else process.env[key] = previous;
        });
    }
    return { names, statements, recorded, clearFailure() { failSql = undefined; }, get closed() { return closed; } };
};

test('실제 마이그레이션 진입점은 SQL과 TS 변경을 순서대로 실행하고 재실행을 건너뛴다', async (t) => {
    const fixture = createFixture(t);
    await runMigration();
    assert.deepEqual(fixture.recorded, migrationNames);
    assert.ok(fixture.statements.some(({ sql }) => sql.startsWith('INSERT INTO admin_users')));
    assert.ok(fixture.statements.some(({ sql }) => sql.startsWith('INSERT INTO admin_permissions')));
    for (const table of ['blog_posts', 'projects']) {
        for (const column of ['content_json', 'content_html', 'content_text']) {
            assert.ok(fixture.statements.some(({ sql }) => sql.startsWith(`ALTER TABLE ${table} ADD COLUMN ${column} `)));
        }
    }
    assert.ok(fixture.statements.some(({ sql }) => sql === 'ALTER TABLE experiences ADD COLUMN achievements JSON NULL'));
    for (const table of ['admin_totp', 'blog_comments', 'visitor_stats']) {
        assert.equal(fixture.statements.filter(({ sql }) => sql.startsWith('CREATE TABLE IF NOT EXISTS ' + table)).length, 1);
    }
    const mutations = fixture.statements.filter(({ sql }) => /^(INSERT|ALTER|CREATE TABLE IF NOT EXISTS (?!schema_migrations))/.test(sql)).length;
    await runMigration();
    assert.deepEqual(fixture.recorded, migrationNames);
    assert.equal(fixture.statements.filter(({ sql }) => /^(INSERT|ALTER|CREATE TABLE IF NOT EXISTS (?!schema_migrations))/.test(sql)).length, mutations);
    assert.equal(fixture.closed, 2);
});

const textColumn = (table_name, column_name, column_type, extras = {}) => ({
    table_name, column_name, column_type, character_set_name: 'utf8mb3',
    is_nullable: 'YES', column_default: null, column_comment: '', extra: '', ...extras
});

test('기존 문의 저장 한도를 늘리면서 본문, 로그, 검색 필드의 4바이트 문자를 지원하고 더 긴 열은 유지한다', async (t) => {
    const fixture = createFixture(t, { applied: migrationNames.filter(name => name !== '010_text_storage.ts'), columns: [
        textColumn('contact_messages', 'name', 'varchar(100)', { is_nullable: 'NO' }),
        textColumn('contact_messages', 'email', 'varchar(150)', { is_nullable: 'NO' }),
        textColumn('contact_messages', 'subject', 'varchar(200)'),
        textColumn('contact_messages', 'message', 'text', { is_nullable: 'NO' }),
        textColumn('blog_posts', 'content_json', 'longtext'),
        textColumn('projects', 'title', 'varchar(300)'),
        textColumn('admin_activity_logs', 'details', 'longtext'),
        textColumn('admin_users', 'password_hash', 'varchar(255)'),
        textColumn('tags', 'slug', 'varchar(100)', { is_nullable: 'NO' })
    ] });
    await runMigration();
    const ddl = fixture.statements.filter(({ sql }) => sql.startsWith('ALTER TABLE'))
        .map(({ sql }) => sql.replaceAll('`', '').toLowerCase()).join('\n');
    for (const [field, definition] of [
        ['name', 'varchar(120)'], ['email', 'varchar(255)'], ['subject', 'varchar(255)'], ['message', 'text'],
        ['content_json', 'longtext'], ['details', 'longtext'], ['title', 'varchar(300)'], ['slug', 'varchar(120)']
    ]) {
        assert.ok(ddl.includes(field + ' ' + definition + ' character set utf8mb4'), field);
    }
    assert.match(ddl, /name varchar\(120\) [^,]+ not null/);
    assert.doesNotMatch(ddl, /admin_users|password_hash/);
    assert.deepEqual(fixture.recorded, ['010_text_storage.ts']);
});

test('기존 프로필의 이름과 직책도 신규 설치와 같이 부분 입력과 null 초기화를 허용한다', async (t) => {
    const fixture = createFixture(t, { applied: migrationNames.filter(name => name !== '010_text_storage.ts'), columns: [
        textColumn('personal_info', 'name', 'varchar(100)', { is_nullable: 'NO' }),
        textColumn('personal_info', 'title', 'varchar(200)', { is_nullable: 'NO', character_set_name: 'utf8mb4' })
    ] });
    await runMigration();
    const ddl = fixture.statements.find(({ sql }) => sql.startsWith('ALTER TABLE')).sql.replaceAll('`', '');
    assert.match(ddl, /name varchar\(150\) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL/);
    assert.match(ddl, /title varchar\(200\) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NULL/);
});

test('정렬 규칙 변경 시 같은 이름이 되는 태그가 있으면 첫 ALTER 전에 중단하고 변경 이력을 남기지 않는다', async (t) => {
    const fixture = createFixture(t, { applied: migrationNames.filter(name => name !== '010_text_storage.ts'), duplicate: true, columns: [
        textColumn('contact_messages', 'message', 'text'),
        textColumn('tags', 'name', 'varchar(100)')
    ] });
    await assert.rejects(runMigration(), /tags\.name/);
    assert.equal(fixture.statements.some(({ sql }) => sql.startsWith('ALTER')), false);
    assert.deepEqual(fixture.recorded, []);
});

test('이전 JS 적용 기록은 같은 이름의 TS 마이그레이션 재실행을 막는다', async (t) => {
    const applied = ['001_schema.sql', '002_seed_admin.js', '003_admin_sessions.sql', '004_blog_block_content.js', '005_project_block_content.js'];
    const fixture = createFixture(t, { applied });
    await runMigration();
    assert.deepEqual(fixture.recorded, migrationNames.slice(5));
    assert.deepEqual([...fixture.names], [...applied, ...fixture.recorded], '기존 이력을 변경하지 않는다');
    const changes = fixture.statements.filter(({ sql }) => /^ALTER TABLE (blog_posts|projects|experiences) /.test(sql));
    assert.equal(changes.length, 4);
    assert.equal(changes[0].sql, 'ALTER TABLE experiences ADD COLUMN achievements JSON NULL');
    assert.match(changes[1].sql, /^ALTER TABLE projects ADD COLUMN IF NOT EXISTS is_operating/);
    assert.match(changes[2].sql, /^ALTER TABLE blog_posts ADD COLUMN IF NOT EXISTS home_order/);
    assert.equal(changes[3].sql, 'ALTER TABLE projects ADD COLUMN IF NOT EXISTS meta_title VARCHAR(300) NULL');
    assert.equal(fixture.closed, 1);
});

test('TS와 JS 파일이 함께 있으면 동일 마이그레이션을 한 번만 실행한다', async (t) => {
    const fixture = createFixture(t);
    const readdirSync = fs.readdirSync;
    t.mock.method(fs, 'readdirSync', (directory, ...args) => {
        const files = readdirSync(directory, ...args);
        return path.resolve(String(directory)) === path.join(rootDir, 'migrations')
            ? [...files, '002_seed_admin.js', '004_blog_block_content.js', '005_project_block_content.js']
            : files;
    });
    await runMigration();
    assert.deepEqual(fixture.recorded, migrationNames);
    assert.equal(fixture.statements.filter(({ sql }) => sql.startsWith('INSERT INTO admin_users')).length, 1);
});

test('TS 마이그레이션 실패는 적용 기록을 남기지 않고 연결을 닫으며 재시도가 가능하다', async (t) => {
    const fixture = createFixture(t, { failSql: 'ALTER TABLE blog_posts ADD COLUMN content_json' });
    await assert.rejects(runMigration(), /migration failed/);
    assert.deepEqual(fixture.recorded, migrationNames.slice(0, 3));
    assert.equal(fixture.names.has('004_blog_block_content.ts'), false);
    assert.equal(fixture.names.has('005_project_block_content.ts'), false);
    assert.equal(fixture.closed, 1);
    fixture.clearFailure();
    await runMigration();
    assert.deepEqual(fixture.recorded, migrationNames);
    assert.equal(fixture.closed, 2);
});

test('단일 변경을 지정하면 이력이 비어 있어도 초기 관리자와 샘플 데이터를 다시 생성하지 않는다', async t => {
    const fixture = createFixture(t);
    const name = '016_managed_content.ts';
    await runMigration(name);
    await runMigration(name);
    await assert.rejects(runMigration('../' + name), /파일명/);
    assert.deepEqual(fixture.recorded, [name]);
    assert.equal(fixture.closed, 3);
    assert.equal(fixture.statements.some(({ sql }) => /admin_users|admin_permissions|open_source_contributions/.test(sql)), false);
    assert.ok(fixture.statements.some(({ sql }) => sql.startsWith('CREATE TABLE IF NOT EXISTS schema_migrations')));
});

test('기존 이력표가 있으면 CREATE 권한 없이 016만 적용하고 재실행을 건너뛴다', async t => {
    const fixture = createFixture(t, { hasHistoryTable: true, failSql: 'CREATE TABLE' });
    const name = '016_managed_content.ts';
    await runMigration(name);
    await runMigration(name);
    assert.deepEqual(fixture.recorded, [name]);
    assert.equal(fixture.statements.filter(({ sql }) => sql.startsWith('ALTER TABLE skills')).length, 1);
});
