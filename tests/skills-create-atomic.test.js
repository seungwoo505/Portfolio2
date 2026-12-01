const test = require('node:test');
const assert = require('node:assert/strict');
const { createSkillsDatabase } = require('./helpers/skills-model-fixture');
const { loadSkillsRoute, requestJson } = require('./helpers/skills-route-loader');

const createSkill = router => requestJson(router, '/skills', {
    method: 'POST', body: { name: '새 스킬', category_id: 1 }
});

test('스킬 생성 응답 조회가 실패하면 INSERT도 롤백하고 재시도할 수 있다', async () => {
    const database = createSkillsDatabase({ failQuery: 'where s.id = ?' });
    const invalidations = [];
    const router = loadSkillsRoute(database.makeModel(), {
        invalidateResources: (...resources) => invalidations.push(resources)
    });

    assert.equal((await createSkill(router)).status, 500);
    assert.equal(database.rows.size, 0);
    assert.deepEqual(invalidations, []);
    const firstConnection = database.connections[0];
    const firstQueries = database.calls.filter(call => call.connection === firstConnection).map(call => call.sql);
    assert.equal(firstQueries.at(-2), 'rollback');
    assert.match(firstQueries.at(-1), /release_lock/);
    assert.equal(firstConnection.released, true);

    const retry = await createSkill(router);
    assert.equal(retry.status, 201);
    assert.equal(retry.body.data.category_name, '개발');
    assert.equal(retry.body.data.name, '새 스킬');
    assert.equal(database.rows.size, 1);
    assert.deepEqual(invalidations, [['skills', 'projects']]);

    const secondConnection = database.connections[1];
    const secondQueries = database.calls.filter(call => call.connection === secondConnection).map(call => call.sql);
    assert.match(secondQueries[0], /get_lock/);
    assert.equal(secondQueries[1], 'start transaction');
    assert.match(secondQueries.at(-3), /where s.id = \?/);
    assert.equal(secondQueries.at(-2), 'commit');
    assert.match(secondQueries.at(-1), /release_lock/);
});

test('스킬 생성 롤백 응답이 유실되면 커넥션을 폐기한다', async () => {
    const database = createSkillsDatabase({ failQuery: 'where s.id = ?', beforeQuery: ({ sql }) => {
        if (sql === 'rollback') throw new Error('롤백 응답 유실');
    } });
    const router = loadSkillsRoute(database.makeModel());

    assert.equal((await createSkill(router)).status, 500);
    assert.equal(database.rows.size, 0);
    assert.equal(database.connections[0].destroyed, true);
    assert.equal(database.connections[0].released, false);
    assert.equal([...database.locks.values()].every(lock => lock.owner === null), true);
});
