const requireCreatedRecord = <T>(record: T | null | undefined): T => {
    if (record == null) throw new Error('생성한 레코드를 찾을 수 없습니다.');
    return record;
};

module.exports = { requireCreatedRecord };
export {};
