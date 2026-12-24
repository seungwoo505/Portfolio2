// LIKE의 패턴 문자는 검색어에 들어와도 문자 그대로 비교한다.
export function containsPattern(term: string): string {
    return `%${term.replace(/[!%_]/g, '!$&')}%`;
}

// columns에는 모델이 정의한 고정 열·표현식만 전달한다.
export function matchColumns(columns: string[], term: string) {
    const pattern = containsPattern(term);
    return {
        condition: '(' + columns.map(column => `${column} LIKE ? ESCAPE '!'`).join(' OR ') + ')',
        params: columns.map(() => pattern)
    };
}

const initials = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';

// 공개 화면의 초성 검색과 같은 음절 범위를 쓰고 나머지 입력은 리터럴로 유지한다.
export function matchContentColumns(columns: string[], term: string) {
    const text = term.normalize();
    if (!/[ㄱ-ㅎ]/.test(text)) return matchColumns(columns, text);
    const pattern = Array.from(text, char => {
        const index = initials.indexOf(char);
        if (index === -1) return char.replace(/[.*+?^$()|[\]{}\\]/g, '\\$&');
        const first = 0xac00 + index * 588;
        return '[' + char + String.fromCharCode(first) + '-' + String.fromCharCode(first + 587) + ']';
    }).join('');
    return {
        condition: '(' + columns.map(column => column + ' REGEXP ?').join(' OR ') + ')',
        params: columns.map(() => pattern)
    };
}
