module.exports = {
    async up(connection) {
        await connection.execute(`
            INSERT INTO open_source_contributions (repository, title, description, pr_url, status)
            VALUES (?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE id = id
        `, [
            'nodejs/node',
            'Node.js에서 스트림 생성 실패 후 파일 핸들이 닫히지 않는 문제 수정',
            '잘못된 옵션으로 읽기·쓰기 스트림을 생성하면 스트림이 파일 핸들의 참조를 남겨 파일을 닫을 수 없었습니다. 옵션을 검증한 뒤 핸들을 연결하고, 초기화 도중 오류가 나면 참조를 해제하도록 수정했습니다. 실패 후에도 핸들을 다시 사용하고 닫을 수 있는지, 이벤트 리스너가 정리되는지 회귀 테스트로 확인했습니다.',
            'https://github.com/nodejs/node/pull/68096',
            'merged'
        ]);
    }
};
export {};
