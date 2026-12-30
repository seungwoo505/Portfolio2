# 포트폴리오 서버 데이터베이스 설계

## 데이터베이스 구조

이 포트폴리오 서버는 MariaDB/MySQL을 사용하여 다음과 같은 데이터를 관리합니다:

### 개인 정보 (personal_info)

- 이름, 직책, 자기소개
- 위치. 기존 이메일·전화번호·소셜 열은 017 이후 보존용입니다.
- 프로필 이미지 URL(`avatar_url`), 이력서 URL

홈과 소개는 개인정보 관리에서 저장한 직책과 한 줄 소개를 사용합니다. 사이트 설정의 `personal_bio`는 푸터에만 표시합니다. 공개한 `contact_email`과 `feature.contact_phone`만 프로필의 연락처에 사용합니다. 공개 프로필은 요청마다 최신 행을 조회하고 `Cache-Control: no-store`로 응답합니다.

### 소셜 링크 (social_links)

- GitHub, LinkedIn, Twitter 등 소셜 미디어 링크
- 플랫폼별 아이콘 및 표시 순서 관리

### 스킬 관리

- **skill_categories**: 스킬 카테고리 (Frontend, Backend, Database 등)
- **skills**: 개별 스킬 정보 (숙련도, 경험년수, 아이콘 등)

### 프로젝트 관리

- **projects**: 프로젝트 기본 정보 (제목, 설명, URL, 상태 등)
- **project_images**: 프로젝트 이미지 갤러리
- **project_skills**: 프로젝트에 사용된 기술 스택 연결

### 오픈소스 기여 (open_source_contributions)

007 마이그레이션이 테이블과 관리자 권한을 추가하고, 008이 병합된 [Node.js PR #68096](https://github.com/nodejs/node/pull/68096)을 첫 항목으로 등록합니다.
이후 기여는 관리자 메뉴의 **오픈소스 기여 관리**에서 추가합니다. **홈 표시 설정**을 처음 저장하기 전에는 최근 등록한 최대 3건을 표시합니다. 저장 후에는 `site_settings.contribution_showcase`의 `featured_ids` 순서와 전체 PR 링크를 사용합니다. 선택을 모두 해제하면 최근 등록한 항목이 다시 나타나지 않습니다. 표시할 항목과 링크가 모두 없으면 홈에서 섹션을 숨깁니다. 공개 API와 웹 서버는 이 응답을 캐시하지 않습니다.

### 댓글과 관리자별 2단계 인증

서버 변경 전에 기존 구조를 백업하고 [009_site_features.sql](../migrations/009_site_features.sql)을 적용합니다. 새 설치에서는 `npm run migrate`에 포함됩니다. 이 파일은 빈 테이블 두 개를 생성하며 기존 사이트 설정이나 관리자 계정을 수정하지 않습니다.

- `blog_comments`는 글, 작성자 표시 이름, 본문, 검토 상태와 시각을 기록합니다. 새 댓글의 상태는 `pending`입니다.
- `admin_totp`는 관리자별로 암호화된 인증 앱 등록 정보와 일회용 복구 코드의 해시를 저장합니다. 본인이 등록을 마쳐야 `enabled_at`이 기록됩니다.
- 기존 미지원 설정은 원래 키에 남고 처음 저장할 때 별도 `feature.` 키에 기록합니다. 기존 `enable_2fa` 값은 로그인에 사용하지 않습니다.

인증 앱용 암호화 키는 서버에서 생성한 32바이트 난수를 64자리 16진수로 인코딩합니다. API는 `TOTP_ENCRYPTION_KEY`를 우선 사용하며, 지정하지 않으면 `/etc/portfolio2/totp.key`를 읽습니다. 여러 API 프로세스가 같은 키를 사용하도록 구성하세요. 저장소, 로그, DB 덤프에 이 값을 포함하지 마세요. 등록 후 키를 바꾸거나 분실하면 기존 인증 앱 등록 정보를 복호화할 수 없습니다. 서버 이전 시에는 기존 키를 별도로 안전하게 이전합니다.

### 블로그 시스템

- **blog_posts**: 블로그 포스트 (제목, 내용, 메타데이터)
- **tags**: 공통 태그 시스템
- **tag_usage**: 프로젝트/블로그 포스트와 태그 연결 테이블

공개 글과 프로젝트 API는 생성·수정 시각(`TIMESTAMP`)을 UTC로 조회하는 DB 환경을 기준으로 합니다. 발행 시각(`published_at DATETIME`)은 기존 이관 자료와 동일하게 한국 시각으로 저장합니다. 새 글과 초안 공개는 같은 저장 기준을 사용하며, 공개 글을 다시 저장해도 발행일은 유지합니다.

공개 API에서 `2026-11-14 15:50:16`에 발행한 글의 발행 시각은 `2026-11-14T15:50:16+09:00`입니다. 같은 순간의 수정 시각은 `2026-11-14T06:50:16Z`입니다. 시간대가 이미 명시된 값과 프로젝트 기간의 날짜는 그대로 둡니다. 다른 자료를 이관할 때는 원본의 시간대와 조회 세션의 시간대를 확인하세요.

### 연락처 및 기타

- **contact_messages**: 연락처 폼으로 받은 메시지
- **experiences**: 경력/학력/자격증 정보
- **site_settings**: 사이트 설정 키-값 저장

## 기존 사이트의 콘텐츠 관리 기능 추가

이미 015까지의 스키마를 사용하는 MariaDB에서는 DB와 이미지 저장소를 백업하고 대상 DB 연결 설정을 확인한 뒤 서버 폴더에서 실행합니다.

```sh
npm run setup:db -- --only 016_managed_content.ts
```

이 명령은 `schema_migrations`에 지정한 파일의 이력만 추가합니다. 이전 설치 이력이 비어 있더라도 초기 관리자나 샘플 데이터를 다시 생성하지 않습니다. 새 DB에는 아래 전체 설치 절차를 사용합니다.

이력표가 있으면 016번은 테이블 생성 권한 없이 실행할 수 있습니다. 이력표 자체가 없을 때는 해당 표를 만들 수 있는 계정이 필요합니다.

- `skills.usage_example`, `projects.is_operating`, `projects.period_label`, `projects.legacy_cover_file`, `blog_posts.home_order`, `blog_posts.heading_mode`를 추가합니다.
- 기존 설정·프로젝트·글·기술이 한 건도 없으면 이전 사이트의 값은 넣지 않습니다. 기존 사이트에서는 기술 사례 세 건과 소개 문구, 운영 표시와 제작 기간 문구, GIF 표지 두 건, 제목 비교 예외, 기술 별칭과 문의 발신·수신 주소를 초기값으로 옮깁니다. 설정된 값과 수정일을 보존합니다.
- MariaDB의 열 추가는 자동 커밋됩니다. 초기값은 별도 트랜잭션에서 `feature.content_seed_v1`과 함께 기록하므로 이력 기록 직전에 중단돼도 다시 실행할 수 있습니다. 이 표시를 지우면 다음 적용 시 초기화가 반복될 수 있습니다.
- 반영 후 관리자에서 콘텐츠 설정과 기존 글·프로젝트를 확인합니다. 문의 메일 발송을 켜기 전에 서버의 SMTP 설정과 승인된 발신 주소, 수신 주소를 확인합니다. 이전 코드로 되돌릴 경우 새 열과 설정은 유지합니다.

로컬 전용 DB가 있다면 `CONTENT_TEST_PORT=포트번호 npm run test:content`로 초기값 이전과 재실행을 검사합니다. 127.0.0.1의 해당 포트에 root로 접속해 임시 DB를 만들고 테스트 종료 시 해당 DB만 삭제합니다. 필요한 경우 `CONTENT_TEST_PASSWORD`를 사용합니다.

## 016 이후 공개 범위와 검색 제목 이관

[017 적용 및 복구 절차](RELEASE-017.md)에서 백업·복원 확인과 필수 스키마를 먼저 확인합니다. 016이 적용된 기존 DB에서는 아래 명령만 실행합니다.

```sh
npm run setup:db -- --only 017_public_controls.ts
```

- `projects.meta_title VARCHAR(300) NULL`을 추가합니다. MariaDB의 열 변경은 자동 커밋되며 별도로 `ALTER` 권한이 필요합니다.
- 설정에 행이 없는 이메일·전화번호만 최신 프로필에서 가져와 비공개로 저장합니다. 공개 여부와 공란을 포함해 기존 설정이 우선합니다. 소셜 링크는 같은 플랫폼이나 주소가 있으면 공개 상태와 순서를 유지합니다.
- 과거 프로필·소셜 설정의 공개를 해제합니다. 푸터용 `personal_bio`는 유지합니다. 공개 화면 스위치는 불리언으로 통일합니다.
- `feature.controls_seed_v1`과 초기 이관은 한 트랜잭션에 들어갑니다. 이 표시는 이관 후 관리자가 지운 링크를 다시 만들지 않도록 유지합니다. 완료 이력은 `schema_migrations.name`으로 확인합니다.

## 017 이후 프로젝트 보류 상태와 표시 설정

018은 `projects.status`가 기존 ENUM이면 끝에 `on_hold`를 추가합니다. 다른 값의 순서와 기존 데이터, 기본값, NULL 허용 여부, 정렬 규칙, 설명은 그대로 유지합니다. 새 설치의 VARCHAR(50)은 변경하지 않습니다.

기존 DB는 017 적용 이력과 현재 열 정의를 먼저 확인하고 백업의 복원 가능 여부를 검증합니다. ENUM 변경에는 ALTER 권한이 필요하며 MariaDB에서 자동 커밋됩니다. 기존 DB에 적용할 명령은 다음과 같습니다.

```sh
npm run setup:db -- --only 018_project_on_hold.ts
```

```sql
SELECT name, applied_at FROM schema_migrations WHERE name = '018_project_on_hold.ts';
SHOW FULL COLUMNS FROM projects WHERE Field = 'status';
SELECT status, COUNT(*) FROM projects GROUP BY status;
```

- 018, API, 웹 순서로 반영합니다. 새 웹은 API의 요약·키워드 기본 지침과 추가 문구 목록을 사용합니다. 보류 상태는 `is_ongoing = 0`입니다. 구버전으로 되돌릴 때는 보류 상태의 프로젝트를 확인하기 전까지 ENUM 값을 제거하지 않습니다.
- `display_options`, `page_content`, 비공개 `ai_settings`는 기존 JSON 설정을 확장합니다. 누락된 항목은 이전 동작에 맞춘 기본값으로 읽습니다. 기존 프로젝트의 요약과 소개는 덮어쓰지 않습니다.
- 분당 단어 수 또는 최소 시간을 변경하면 같은 트랜잭션에서 기존 블로그 글의 읽는 시간을 다시 계산합니다. 수정일은 유지하며, 저장이 실패하면 설정과 읽는 시간 모두 이전 상태로 돌아갑니다.
- 격리된 로컬 MariaDB에서 `CONTENT_TEST_PORT=포트번호 npm run test:content`로 018 재실행, 보류 상태 저장, 읽는 시간 동시 수정과 롤백, 댓글 이동, 문구 병합을 검사할 수 있습니다.

## 설치 및 설정

### 1. 의존성 설치

```bash
npm install
```

### 2. 환경 변수 설정

`.env` 파일을 생성하고 다음 내용을 설정하세요:

```env
# 데이터베이스 설정
DB_HOST=localhost
DB_PORT=3300
DB_USER=your_username
DB_PASSWORD=your_password
DB_SCHEMA=portfolio_db

# 서버 설정
PORT=3333
NODE_ENV=development

# 리버스 프록시 설정
# TLS는 Nginx 같은 프록시에서 종료하고 Node 서버는 내부 HTTP로 실행합니다.
TRUST_PROXY=1

# CORS 설정
LOCALHOST=http://localhost:3000
MY_HOST=https://your-domain.com
```

### 3. 데이터베이스 생성

먼저 MariaDB/MySQL에서 데이터베이스를 생성하세요:

```sql
CREATE DATABASE portfolio_db CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER 'portfolio_user'@'localhost' IDENTIFIED BY 'your_password';
GRANT ALL PRIVILEGES ON portfolio_db.* TO 'portfolio_user'@'localhost';
FLUSH PRIVILEGES;
```

### 4. 테이블 생성 및 초기 데이터 삽입

```bash
npm run setup:db
```

또는 수동으로:

```bash
npm run migrate
```

### 5. 서버 실행

```bash
# 개발 모드
npm run dev

# 프로덕션 모드
npm start
```

## API 엔드포인트

### 개인 정보

- `GET /public/profile` - 개인 정보 조회
- `GET /admin/personal-info` - 관리자 개인 정보 조회
- `PUT /admin/personal-info` - 개인 정보 수정

### 소셜 링크

- `GET /public/social-links` - 모든 소셜 링크 조회
- `GET /admin/social-links` - 관리자 소셜 링크 조회
- `POST /admin/social-links` - 소셜 링크 추가
- `PUT /admin/social-links/:id` - 소셜 링크 수정
- `DELETE /admin/social-links/:id` - 소셜 링크 삭제

### 스킬

- `GET /public/skills` - 모든 스킬 및 카테고리 조회
- `GET /public/skills/featured` - 주요 스킬만 조회
- `POST /admin/skills` - 새 스킬 추가

### 프로젝트

- `GET /public/projects` - 프로젝트 목록 조회
- `GET /public/projects/:slug` - 특정 프로젝트 상세 조회
- `GET /admin/projects` - 관리자 프로젝트 목록 조회
- `POST /admin/projects` - 새 프로젝트 생성
- `GET /admin/projects/slug/:slug` - 관리자 프로젝트 상세 조회
- `PUT /admin/projects/slug/:slug` - 프로젝트 수정
- `DELETE /admin/projects/slug/:slug` - 프로젝트 삭제

### 블로그

- `GET /public/posts` - 블로그 포스트 목록
- `GET /public/posts/:slug` - 특정 포스트 조회
- `GET /admin/blog/posts` - 관리자 블로그 포스트 목록 조회
- `POST /admin/blog/posts` - 새 포스트 생성
- `GET /admin/blog/posts/slug/:slug` - 관리자 포스트 상세 조회
- `PUT /admin/blog/posts/slug/:slug` - 포스트 수정
- `PUT /admin/blog/posts/slug/:slug/publish` - 포스트 발행 상태 수정
- `PUT /admin/blog/posts/slug/:slug/featured` - 포스트 추천 상태 수정
- `DELETE /admin/blog/posts/slug/:slug` - 포스트 삭제

### 연락처

- `POST /public/contact` - 연락처 메시지 전송
- `GET /admin/contacts` - 연락처 메시지 조회
- `PUT /admin/contacts/:id/read` - 연락처 읽음 처리
- `DELETE /admin/contacts/:id` - 연락처 메시지 삭제

### 설정

- `GET /public/settings` - 공개 사이트 설정 조회

### 헬스체크

- `GET /health` - 서버 상태 확인

## 사용법 예시

### Next.js에서 데이터 가져오기

```javascript
// pages/index.js - 홈페이지
export async function getStaticProps() {
  const [personalInfo, featuredSkills, featuredProjects] = await Promise.all([
    fetch(`${process.env.API_URL}/public/profile`).then((r) => r.json()),
    fetch(`${process.env.API_URL}/public/skills/featured`).then((r) => r.json()),
    fetch(`${process.env.API_URL}/public/projects?featured=true`).then((r) =>
      r.json()
    ),
  ]);

  return {
    props: {
      personalInfo: personalInfo.data,
      featuredSkills: featuredSkills.data,
      featuredProjects: featuredProjects.data,
    },
    revalidate: 3600, // 1시간마다 재생성
  };
}
```

```javascript
// pages/projects/index.js - 프로젝트 목록
export async function getStaticProps() {
  const response = await fetch(`${process.env.API_URL}/public/projects`);
  const { data: projects } = await response.json();

  return {
    props: { projects },
    revalidate: 1800, // 30분마다 재생성
  };
}
```

```javascript
// pages/blog/[slug].js - 개별 블로그 포스트
export async function getStaticPaths() {
  const response = await fetch(`${process.env.API_URL}/public/posts`);
  const { data: posts } = await response.json();

  const paths = posts.map((post) => ({
    params: { slug: post.slug },
  }));

  return { paths, fallback: "blocking" };
}

export async function getStaticProps({ params }) {
  const response = await fetch(
    `${process.env.API_URL}/public/posts/${params.slug}`
  );

  if (!response.ok) {
    return { notFound: true };
  }

  const { data: post } = await response.json();
  return {
    props: { post },
    revalidate: 3600,
  };
}
```

### API 호출 헬퍼 함수

```javascript
// lib/api.js
const API_BASE = process.env.NEXT_PUBLIC_API_URL || "http://localhost:3333";

export const api = {
  // 개인 정보
  getPersonalInfo: () =>
    fetch(`${API_BASE}/public/profile`).then((r) => r.json()),

  // 프로젝트
  getProjects: (params = {}) => {
    const query = new URLSearchParams(params);
    return fetch(`${API_BASE}/public/projects?${query}`).then((r) => r.json());
  },

  // 블로그
  getBlogPosts: (params = {}) => {
    const query = new URLSearchParams(params);
    return fetch(`${API_BASE}/public/posts?${query}`).then((r) => r.json());
  },

  // 연락처
  sendContactMessage: (data) =>
    fetch(`${API_BASE}/public/contact`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }).then((r) => r.json()),
};
```

## 배포 시 고려사항

1. **환경 변수**: 운영 환경의 데이터베이스 정보, CORS, 리버스 프록시 설정
2. **CORS**: 프론트엔드 도메인을 CORS 설정에 추가
3. **보안**: Rate limiting, 문의 API 별도 제한, helmet 미들웨어가 활성화되어 있음
4. **로깅**: log.js를 통한 로그 관리
5. **데이터베이스**: 커넥션 풀링과 에러 핸들링 구현됨

## 업데이트 및 마이그레이션

새로운 테이블이나 컬럼 추가 시:

1. `database-schema.sql` 파일 업데이트
2. 새로운 마이그레이션 파일 생성
3. `migrations/` 폴더에 타임스탬프 기반 파일 추가
4. `npm run migrate` 실행

경력 성과를 저장하는 서버를 배포하기 전에 `npm run migrate`로 `006_experience_achievements.ts`를 적용해야 합니다. 이 마이그레이션은 `experiences.achievements`에 `NULL`을 허용하는 JSON 컬럼을 추가합니다. 기존 경력의 성과는 관리자 조회에서 빈 배열로 표시됩니다.

`npm run migrate:content`는 원본에 성과 컬럼이 있으면 성과도 복사합니다. 이 경우 대상 DB에 006 마이그레이션을 먼저 적용해야 하며, 대상에 컬럼이 없으면 데이터 복사 전에 중단합니다. 원본에 성과 컬럼이 없으면 대상 DB에 저장된 기존 성과가 유지됩니다.

이 구조를 통해 확장 가능하고 유지보수가 쉬운 포트폴리오 서버를 구축할 수 있습니다!
