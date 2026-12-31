# Portfolio Server (Backend API)

**Express.js 기반의 고성능 포트폴리오/블로그 백엔드 API 서버**

포트폴리오 프론트엔드와 연동되는 완전한 RESTful API 서버입니다. MySQL 데이터베이스 기반으로 구축되었으며, JWT 인증, 관리자 시스템, 파일 업로드, 캐싱 등 엔터프라이즈급 기능을 제공합니다.

## 목차

- [주요 기능](#-주요-기능)
- [기술 스택](#-기술-스택)
- [프로젝트 구조](#-프로젝트-구조)
- [설치 및 실행](#-설치-및-실행)
- [환경 설정](#-환경-설정)
- [API 문서](#-api-문서)
- [데이터베이스 스키마](#-데이터베이스-스키마)
- [보안 기능](#-보안-기능)
- [성능 최적화](#-성능-최적화)
- [배포 가이드](#-배포-가이드)
- [개발 가이드](#-개발-가이드)

## 주요 기능

### **포트폴리오 관리**

- 개인 정보 및 소셜 링크 관리
- 프로젝트 포트폴리오 CRUD (상세 설명, 이미지, 데모/깃허브 링크)
- 기술 스택 관리 (카테고리별, 숙련도 표시)
- 경력/경험 관리
- 관심사/취미 관리
- 태그 시스템 및 SEO 최적화

### **블로그 시스템**

- 블로그 포스트 CRUD (마크다운 지원)
- 포스트 발행/비발행 관리
- 태그 기반 분류 및 검색
- 조회수 추적 및 인기 포스트
- 이미지 업로드 및 관리

### **관리자 시스템**

- JWT 기반 인증 및 권한 관리
- 역할 기반 접근 제어 (super_admin, admin, editor)
- 세분화된 권한 시스템
- 관리자 활동 로그 및 감사 추적
- 대시보드 및 통계
- 방문 통계에서 순방문자와 페이지별 조회수를 일자·국가별로 조회

### **연락처 관리**

- 연락처 폼 메시지 수집
- 읽음/읽지 않음 상태 관리
- 이메일 알림 (선택사항)

### **보안 및 성능**

- Rate Limiting (DDoS/브루트포스 방지)
- 리버스 프록시 기반 HTTPS 운영
- Helmet.js 보안 헤더
- Redis 캐싱 (선택사항)
- 파일 업로드 보안
- SQL 인젝션 방지

## 기술 스택

### **Backend Framework**

- **Express.js** - Node.js 웹 프레임워크
- **Node.js** - JavaScript 런타임

### **데이터베이스**

- **MySQL/MariaDB** - 관계형 데이터베이스
- **MySQL2** - Node.js MySQL 드라이버

### **인증 및 보안**

- **JWT** - JSON Web Token 인증
- **bcryptjs** - 패스워드 해싱
- **Helmet.js** - 보안 헤더 설정
- **express-rate-limit** - Rate Limiting

### **파일 처리**

- **Multer** - 파일 업로드 처리
- **compression** - 응답 압축

### **로깅 및 모니터링**

- **Winston** - 로깅 라이브러리
- **winston-daily-rotate-file** - 로그 로테이션

### **API 문서화**

- **Swagger/OpenAPI** - API 문서 자동 생성
- **swagger-ui-express** - API 문서 UI

### **캐싱 (선택사항)**

- **Redis** - 메모리 캐시
- **node-cache** - 인메모리 캐시

### **AI 통합 (선택사항)**

- **OpenAI Responses API** - 관리자 편집기의 본문 요약 및 키워드 생성

## 프로젝트 구조

```
portfolio-server/
├──  server.ts                    # 메인 서버 파일
├──  app.ts                       # Express 앱 조립
├──  package.json                 # 프로젝트 설정 및 의존성
├──  .env.example                 # 환경 변수 예시 파일
├──  db.ts                        # 데이터베이스 연결 설정
├──  log.ts                       # 로깅 설정
│
├──  models/                      # 데이터베이스 모델
│   ├──  db-utils.js              # DB 유틸 호환 엔트리
│   ├──  db-utils/                # 쿼리 실행, 배치, 트랜잭션 유틸
│   ├──  projects.js              # 프로젝트 모델 호환 엔트리
│   ├──  projects/                # 프로젝트 조회, 필터, 관계, 변경 로직
│   ├──  blog-posts.js            # 블로그 모델 호환 엔트리
│   ├──  blog-posts/              # 블로그 조회, 필터, 태그, 변경 로직
│   ├──  admin-users.js           # 관리자 사용자 모델 호환 엔트리
│   └──  admin-users/             # 인증, 세션, 토큰, 권한, 사용자 로직
│
├──  routes/                      # API 라우트
│   ├──  public.ts                # 공개 API 호환 엔트리
│   ├──  public/                  # 공개 프로필, 프로젝트, 블로그, 문의 라우트
│   ├──  admin.js                 # 관리자 라우트 호환 엔트리
│   ├──  admin/                   # 관리자 도메인별 라우트
│   └──  monitoring.ts            # 모니터링 API
│
├──  middleware/                  # 미들웨어
│   ├──  auth.ts                  # 인증 미들웨어 호환 엔트리
│   ├──  auth/                    # 토큰, 권한, 활동 로그 미들웨어
│   ├──  rate-limiters.ts         # 요청 제한 미들웨어
│   └──  error-handlers.ts        # 공통 에러 처리
│
├──  utils/                       # 유틸리티
│   ├──  cache.ts                 # 메모리 캐시 호환 엔트리
│   ├──  cache/                   # 캐시 저장소, 로더, 무효화, 락
│   ├──  redis-cache.ts           # Redis 캐시 호환 엔트리
│   ├──  redis-cache/             # Redis 연결, 명령, 통계
│   ├──  upload.ts                # 업로드 유틸 호환 엔트리
│   └──  upload/                  # 업로드 경로, 검증, 저장소
│
├──  mcp/                         # Portfolio MCP 서버
│   ├──  src/server.js            # stdio MCP 서버 엔트리
│   └──  README.md                # MCP 실행 및 연결 문서
│
├──  docs/                        # 운영/배포/DB 문서
│   └──  assets/                  # 문서 이미지
│
├──  scripts/                     # 운영 스크립트
│   ├──  setup-database.js        # DB 초기 설정 스크립트
│   └──  run-ip-useragent-migration.js
│
├──  services/                    # OpenAI 연동 및 로컬 요약·키워드 처리
│   └──  content-ai.ts            # 요약 및 키워드 생성 서비스 엔트리
│
├──  uploads/                     # 업로드된 파일
│   └──  images/                  # 이미지 파일들
│
├──  logs/                        # 로그 파일들
│   └──  *.log                    # 일별 로그 파일들
│
└──  README.md                    # 서버 개요 문서
```

## 설치 및 실행

### **1. 저장소 클론**

```bash
git clone https://github.com/seungwoo505/Portfolio2.git portfolio-server
cd portfolio-server
```

### **2. 의존성 설치**

로컬과 CI 모두 `.nvmrc`의 Node.js 버전을 사용합니다. NVM을 사용할 때는 이 디렉터리에서 `nvm use`를 실행합니다. 해당 버전이 아직 없으면 `nvm install`로 설치합니다.

```bash
npm install
```

### **3. 환경 변수 설정**

```bash
# .env 파일 생성 및 편집
nano .env
```

### **4. 데이터베이스 설정**

```bash
# 데이터베이스 설정 (필요시)
npm run setup:db
```

### **5. 서버 실행**

```bash
# 개발 모드 (nodemon 사용)
npm run dev

# 프로덕션 모드
npm start
```

서버는 개발/운영 모두 기본적으로 `http://localhost:3333`에서 실행됩니다. 운영 환경의 HTTPS는 Nginx 같은 리버스 프록시에서 처리합니다.

## 환경 설정

### **필수 환경 변수**

```env
# 서버 설정
NODE_ENV=development
PORT=3333
TRUST_PROXY=0
REQUEST_TIMEOUT=3000
LOG_LEVEL=info
ENABLE_VERBOSE_LOGS=false
SLOW_REQUEST_MS=1000

# 데이터베이스 설정
DB_HOST=localhost
DB_PORT=3300
DB_USER=root
DB_PASSWORD=your_password
DB_SCHEMA=portfolio_db

# JWT 설정 (보안상 매우 중요!)
JWT_SECRET=generate_a_64_character_random_access_secret
JWT_REFRESH_SECRET=generate_a_different_64_character_random_refresh_secret
ADMIN_SESSION_RETAIN_DAYS=7

# CORS 설정
LOCALHOST=http://localhost:3000
MY_HOST=https://your-domain.com

# 리버스 프록시 설정
# Nginx 같은 단일 프록시 뒤에서 운영할 때 1로 설정합니다.
TRUST_PROXY=1
```

`.env.example`은 개발용 예시 파일입니다. `NODE_ENV=production`에서는 `change_me`, `example.com`, `your-*` 같은 placeholder 값, 32자 미만 JWT secret, 동일한 access/refresh secret, 짧은 bootstrap password가 서버 시작 단계에서 차단됩니다.

개발 환경에서 `LOCALHOST`를 루프백 주소로 설정하면 같은 프로토콜과 포트의 `localhost`, `127.0.0.1`, `[::1]` Origin을 허용합니다.

운영 배포 시 TLS 인증서는 Nginx 같은 리버스 프록시에서 처리합니다. Node 서버는 내부 HTTP 포트로만 실행되며, 외부 HTTPS 요청은 프록시를 통해 전달합니다.

`TRUST_PROXY`는 리버스 프록시 없이 직접 실행하면 `0`으로 둡니다. Nginx 같은 단일 프록시 뒤에서 운영할 때는 `1`로 설정해야 `req.ip`, 관리자 토큰 IP 검증, rate limit이 실제 클라이언트 IP 기준으로 동작합니다.

`REQUEST_TIMEOUT`은 일반 API 요청의 미들웨어 제한입니다. `/admin/ai/*`에는 `AI_REQUEST_TIMEOUT`을 적용합니다. AI 처리에 적용되는 `AI_ROUTE_TIMEOUT`이 먼저 만료되면 HTTP `504`로 응답하며, 전체 요청의 미들웨어 제한이 먼저 만료되면 HTTP `408`로 응답합니다.

운영 환경에서는 `ENABLE_VERBOSE_LOGS=false`를 유지하면 상세 디버그 로그가 출력되지 않습니다. `SLOW_REQUEST_MS`는 지정한 밀리초보다 오래 걸린 요청만 느린 요청 로그로 남깁니다.

만료되었거나 오래 전에 폐기된 관리자 세션은 `npm run sessions:cleanup`으로 정리합니다. `ADMIN_SESSION_RETAIN_DAYS`는 폐기된 세션을 며칠 보관할지 지정합니다.

### **선택적 환경 변수**

```env
# 소켓을 지정하면 TCP 연결보다 우선합니다. OCI의 두 워커는 기본적으로 127.0.0.1:6379를 사용합니다.
# 단일 프로세스에서 공유 기능을 시험하려면 PORTFOLIO_VALKEY_PORT를 지정하세요.
REDIS_SOCKET=
REDIS_RETRY_DELAY_MS=30000

# 공개 API 캐시
PUBLIC_CACHE_TTL_SECONDS=300
PUBLIC_HTTP_MAX_AGE_SECONDS=60
PUBLIC_HTTP_STALE_SECONDS=300
PUBLIC_VIEW_DEDUPE_TTL_SECONDS=300

# API 요청 제한
PUBLIC_RATE_LIMIT_MAX=600
AI_RATE_LIMIT_MAX=10
MONITORING_RATE_LIMIT_MAX=60

# OpenAI 연동 (선택 사항)
OPENAI_API_KEY=
OPENAI_MODEL=gpt-6.2-sol
AI_REQUEST_TIMEOUT=15000
AI_ROUTE_TIMEOUT=14500
AI_CONTENT_MAX_LENGTH=20000
AI_TECH_TAGS_MAX=30
AI_TECH_TAG_MAX_LENGTH=80
AI_MAX_KEYWORDS=20

# 파일 업로드 설정
UPLOAD_MAX_FILE_SIZE=20971520

# 공개 문의 API 제한
CONTACT_RATE_LIMIT_MAX=5
CONTACT_RECENT_WINDOW_HOURS=1
CONTACT_RECENT_IP_MAX=3
CONTACT_DUPLICATE_TTL_SECONDS=300
```

`PUBLIC_VIEW_DEDUPE_TTL_SECONDS`는 같은 IP/User-Agent가 같은 글이나 프로젝트 조회수를 다시 증가시킬 수 있는 최소 간격입니다.
`PUBLIC_RATE_LIMIT_MAX`는 `/public/*` 공개 API의 1분당 IP별 최대 요청 수입니다. `AI_RATE_LIMIT_MAX`는 `/admin/ai/*`, `MONITORING_RATE_LIMIT_MAX`는 `/monitoring/*`의 1분당 IP별 최대 요청 수입니다.
`CONTACT_DUPLICATE_TTL_SECONDS`는 같은 IP/User-Agent가 같은 이메일/메시지 문의를 다시 제출할 수 있는 최소 간격입니다.

OpenAI를 사용하려면 API 크레딧이 있는 OpenAI API 조직의 프로젝트 키를 백엔드 환경 변수 `OPENAI_API_KEY`에 설정합니다. `OPENAI_MODEL`을 생략하면 `gpt-6.2-sol`을 사용합니다. 키는 서버의 비밀 설정에 보관하고 프런트엔드 환경 변수나 저장소에 넣지 마세요. [OpenAI API 빠른 시작](https://developers.openai.com/api/docs/quickstart) · [GPT-6.2 Sol 모델](https://developers.openai.com/api/docs/models/gpt-6.2-sol) · [API 크레딧 안내](https://developers.openai.com/api/docs/guides/chatgpt-api-credits)

서버는 Responses API를 `store: false`로 호출합니다. 요약과 키워드를 함께 요청하면 한 번의 API 호출로 처리합니다. 키가 없거나 OpenAI 요청에 실패하면 서버에서 로컬 방식으로 생성합니다.

### 문의 접수 메일

문의 저장이 완료되면 `noreply@noonday.io`에서 참조 없이 메일 두 통을 따로 보냅니다. 문의자는 제목과 본문이 담긴 접수 확인 메일을 받습니다. 담당자(`seungwoo@noonday.io`)는 `[문의] 제목 · 포트폴리오` 형식의 알림을 받습니다. 본문에는 문의자의 이름, 이메일, 메시지가 담깁니다. 양쪽 모두 답장하면 상대방에게 연결됩니다.

담당자 알림의 `Message-ID`는 발송 API 호스트에서 생성한 `<UUID@api.noonday.io>` 형식을 사용합니다. 메일 클라이언트가 대괄호 안의 분류를 생략해도 제목에 포트폴리오 표시가 남습니다. 메일 서버에서 발신 주소나 제목에 따른 스팸 검사 예외를 추가하지 않습니다.

- 운영 API가 시작할 때 `/etc/portfolio2/contact-mail.json`에서 발송 전용 SMTP 계정의 `user`와 `pass`를 읽습니다. 서비스 계정만 읽을 수 있도록 권한을 `0400`으로 설정하고 저장소나 웹 빌드에 포함하지 않습니다. 설정 변경은 API를 다시 시작할 때 반영됩니다.
- 문의 접수가 가능하고 발송 설정을 읽은 경우에만 `GET /public/contact/status` 응답에 `emailCopy: true`가 포함됩니다. 이 값은 개별 메일의 도착 여부를 나타내지 않습니다.
- 중복 접수는 발송하지 않습니다. API 워커들은 Valkey에서 같은 문의자 주소의 발송 한도를 공유합니다. `CONTACT_RECENT_WINDOW_HOURS` 동안 최대 `CONTACT_RECENT_IP_MAX`건이며 기본값은 한 시간에 세 건입니다. 접수 확인과 담당자 알림 두 통을 한 건으로 셉니다.
- 한쪽 발송이 실패해도 다른 쪽은 독립적으로 처리합니다. 발송 한도 초과, 설정 누락이나 SMTP 장애가 발생해도 저장한 문의는 관리자 화면에 남습니다. 중복 발송을 막기 위해 자동 재시도하지 않습니다. 연결 점검은 메일을 보내지 않는 `verify()`로 수행합니다.

## API 문서

### **Swagger UI 접근**

서버 실행 후 다음 URL에서 API 문서를 확인할 수 있습니다:

- **개발 환경**: `http://localhost:3333/api-docs`
- **프로덕션**: `https://api.your-domain.com/api-docs`

### **주요 API 엔드포인트**

#### ** 공개 API (인증 불필요)**

```bash
# 포트폴리오 정보
GET /public/profile         # 개인 정보
GET /public/social-links    # 소셜 링크
GET /public/skills          # 기술 스택
GET /public/skills/featured # 주요 기술 스택
GET /public/projects        # 프로젝트 목록
GET /public/projects/:slug  # 특정 프로젝트
POST /public/projects/:slug/view # 프로젝트 조회수 증가
GET /public/experiences     # 경력/경험
GET /public/experiences/timeline # 타임라인
GET /public/interests       # 관심사
GET /public/contributions   # 설정한 대표 PR과 전체 PR 링크 (기본 3건)

# 블로그
GET /public/posts           # 발행된 블로그 포스트
GET /public/posts/:slug     # 특정 포스트
GET /public/posts/tag/:tag  # 태그별 포스트
POST /public/posts/:slug/view # 포스트 조회수 증가

# 기타
GET /public/tags            # 공개 태그
GET /public/settings        # 공개 사이트 설정
POST /public/contact        # 연락처 메시지
GET /health                     # 헬스체크
```

기존 `/api/public/*`, `/api/admin/*` 경로 prefix는 제거되었습니다. 신규 프론트와 MCP는 `/public/*`, `/admin/*` 경로를 기준으로 연동합니다.

#### ** 관리자 API (JWT 인증 필요)**

```bash
# 인증
POST /admin/login           # 관리자 로그인
POST /admin/logout          # 로그아웃
GET /admin/me               # 내 정보
PUT /admin/password         # 비밀번호 변경

# 대시보드
GET /admin/dashboard        # 대시보드 통계
GET /admin/logs             # 활동 로그
GET /admin/logs/stats       # 활동 로그 통계
GET /admin/logs/export      # 활동 로그 CSV

# AI 도구
POST /admin/ai/summarize    # AI 요약 생성
POST /admin/ai/keywords     # AI 키워드 추출

# 블로그 관리
GET /admin/blog/posts       # 모든 포스트 (비공개 포함)
POST /admin/blog/posts      # 새 포스트 생성
GET /admin/blog/posts/slug/:slug # 포스트 상세
PUT /admin/blog/posts/slug/:slug # 포스트 수정
DELETE /admin/blog/posts/slug/:slug # 포스트 삭제
PUT /admin/blog/posts/slug/:slug/publish # 발행/비발행
PUT /admin/blog/posts/slug/:slug/featured # 추천/추천해제

# 프로젝트 관리
GET /admin/projects         # 모든 프로젝트
POST /admin/projects        # 새 프로젝트 생성
GET /admin/projects/slug/:slug # 프로젝트 상세
PUT /admin/projects/slug/:slug # 프로젝트 수정
DELETE /admin/projects/slug/:slug # 프로젝트 삭제

# 오픈소스 기여 관리
GET /admin/contributions    # 등록된 전체 기여와 홈 표시 설정
POST /admin/contributions   # 기여 등록
PUT /admin/contributions/showcase # 대표 PR 순서와 전체 PR 링크 저장
PUT /admin/contributions/:id # 기여 수정
DELETE /admin/contributions/:id # 기여 삭제

# 프로필/소셜 링크 관리
GET /admin/personal-info    # 개인 정보 조회
PUT /admin/personal-info    # 개인 정보 수정
GET /admin/social-links     # 소셜 링크 조회
POST /admin/social-links    # 소셜 링크 생성
PUT /admin/social-links/:id # 소셜 링크 수정
DELETE /admin/social-links/:id # 소셜 링크 삭제

# 연락처 관리
GET /admin/contacts         # 연락처 메시지
PUT /admin/contacts/:id/read # 읽음 처리
DELETE /admin/contacts/:id  # 연락처 메시지 삭제

# 설정 관리
GET /admin/settings         # 사이트 설정
PUT /admin/settings         # 설정 업데이트
```

#### 사이트 콘텐츠 설정

기존 DB에는 [016 변경 적용 방법](docs/README-DB.md#기존-사이트의-콘텐츠-관리-기능-추가)을 확인하고 DB, API, 웹 순서로 반영합니다. 관리자는 `settings.read`로 `GET /admin/settings?defaults=1`에서 값과 편집기 기본값을 조회하고 `settings.update`로 `PUT /admin/settings`에 변경한 항목을 보냅니다. 저장된 공개 설정은 `GET /public/settings`에서 확인할 수 있습니다.

| 항목 | 동작 |
| --- | --- |
| `page_content`, `home_layout` | 기본값과 다른 문구, 홈 여섯 영역의 순서·노출 여부. 점검 중에는 점검 문구만 공개 |
| `header_links`, `footer_links`, `technology_aliases` | 메뉴 이름과 주소, 이전 프로젝트 필터명과 현재 기술명 |
| `hero_image_light`, `hero_image_dark` | 홈의 테마별 이미지. 일반 설정 이미지와 같은 참조 및 정리 절차 적용 |
| `home_post_limit`, `home_project_limit`, `rss_item_limit` | 각각 1~50. 추천 목록은 표시 순서가 작은 항목부터 조회 |
| `blog_featured_limit`, `blog_tag_limit`, `home_technology_limit` | 0~50. 0이면 해당 영역이나 태그 숨김 |
| `canonical_scope` | `home`은 홈에만 정규 주소 적용. `site`는 경로 없는 HTTPS 주소를 공개 링크, 사이트맵, RSS에 사용 |
| `mail_settings`, `ai_settings` | 관리자만 조회. SMTP 자격 증명과 AI 키는 서버에서 관리 |
| `upload_max_mib`, `allowed_file_types` | 업로드 제약. `files.create` 권한으로 `GET /admin/upload/policy`에서 적용 중인 바이트 한도와 형식 확인 |

#### 홈 대표 PR 설정

`contributions.update` 권한으로 `PUT /admin/contributions/showcase`에 다음 값을 보냅니다.

| 필드 | 값 |
| --- | --- |
| `limit` | 대표 PR 개수. 1~20이며 생략하면 3입니다. |
| `featured_ids` | 등록된 기여 ID를 표시 순서대로 나열합니다. 중복 없이 `limit`개까지 선택하며 빈 배열도 허용합니다. |
| `pulls_url` | GitHub 저장소의 PR 탭에서 `is:pr author:계정명`으로 검색한 HTTPS 주소. 빈 문자열이면 버튼을 숨깁니다. |
| `project_name` | 버튼에 표시할 이름. 최대 40자이며 빈 문자열이면 기본 문구를 사용합니다. |

기존 `site_settings`의 비공개 JSON 항목 `contribution_showcase`에 저장합니다. 관리 목록의 `showcase`가 `null`인 최초 상태에서만 최근 3개를 사용합니다. 저장 후에는 선택된 항목 중 남아 있는 기여만 공개합니다. 공개 응답의 `data`는 대표 PR 배열이며 `showcase`에는 링크와 표시명, 지정한 경우 표시 개수가 포함됩니다. 전체 목록은 관리 API에서 조회합니다.

### 방문 통계

관리자 메뉴의 **방문 통계**(`/admin/analytics`)에서 **배포 이후**와 **이전 로그**를 전환합니다. 두 자료의 수치는 합산하지 않습니다. 날짜 경계는 한국 시간 자정이고 직접 지정한 종료일도 포함합니다. 국가별 표에는 선택 기간의 모든 국가가 나옵니다.

- **배포 이후**(`dataset=live`, 기본값)에는 2026년 12월 23일 18시 40분 21초부터 수집한 공개 페이지 방문 기록이 나옵니다. 오늘·어제·최근 7일·최근 30일·전체·직접 지정 기간과 국가를 함께 선택합니다. 오늘과 누적 카드는 국가만 반영합니다.
- **이전 로그**(`dataset=legacy`)에는 2026년 12월 15일 09시 59분 26초부터 배포 직전까지 보관된 API 로그에서 복원한 블로그 글과 프로젝트 상세 조회 요청이 나옵니다. 전체(기본값)와 이 기간 안의 직접 지정만 지원합니다. `requests`는 HTTP 200인 조회 요청 수, `uniqueIps`는 각 범위에서 같은 IP를 한 번만 센 값입니다. 중복 요청이나 봇이 포함될 수 있습니다. 다른 페이지의 방문, 브라우저별 순방문자, 유입 경로, 기기는 알 수 없습니다.

| 경로 | 권한 | 처리 내용 |
| --- | --- | --- |
| `POST /public/visits` | 허용된 사이트 출처 | 공개 페이지 한 번의 조회를 기록합니다. 같은 이벤트를 다시 보내도 한 번만 셉니다. |
| `GET /admin/analytics` | `dashboard.read` | 선택한 자료를 기간·날짜·페이지·국가별로 집계합니다. 원문 IP와 개인별 식별자는 응답에서 제외합니다. |
| `GET /admin/analytics/ips` | `super_admin` | **접속 IP**를 열었을 때 보관 중인 IP와 국가별 집계를 20건씩 표시합니다. 이전 로그는 요청 수와 최근 요청 시각을 제공합니다. |
| `GET /admin/analytics/ips/pages` | `super_admin` | IP 행을 펼치면 같은 자료·기간·국가에서 선택한 IP의 페이지별 집계 또는 시간순 기록을 20건씩 표시합니다. |

**접속 IP → 페이지 보기**에서 **페이지별**을 선택하면 횟수가 많은 순서로 마지막 조회 시각과 함께 표시합니다. **시간순**은 오래된 조회부터 한 건씩 표시합니다. 같은 초에 기록된 요청의 실제 순서는 다를 수 있습니다. 블로그 글과 프로젝트는 현재 공개된 제목을 누르면 새 탭에서 열립니다. 비공개 또는 삭제된 콘텐츠는 경로만 남기고 제목과 링크를 숨깁니다. 같은 IP를 여러 사람이 공유할 수 있습니다.

상세 요청에는 목록에서 받은 `recordId`와 동일한 필터를 보냅니다. `order`는 `pages`(기본값) 또는 `timeline`, `page`는 1부터 시작합니다. 원문 IP를 URL에 넣지 않습니다. 목록을 조회한 뒤 추가된 기록은 새로고침하면 반영되고, 보관 기간이 지난 IP는 상세 조회에서도 제외합니다.

- **순방문자**는 브라우저에 365일 동안 저장하는 `noonday_visitor` 쿠키의 무작위 ID를 해시해 구분합니다. 같은 브라우저가 여러 날 방문해도 선택 기간 내 한 명으로 계산합니다. 쿠키를 지우거나 기기·브라우저가 바뀌면 다른 방문자로 집계될 수 있습니다.
- **조회수**는 공개 페이지를 열거나 다른 경로로 이동할 때 기록합니다. 검색 조건·해시 변경, 로그인한 관리자, 알려진 봇은 제외합니다. 상세 페이지는 공개된 글과 프로젝트만 기록합니다. 기존 글과 프로젝트의 `view_count`는 계속 별도로 관리합니다.
- **국가**는 서버가 확인한 IPv4·IPv6 주소와 [geoip-country](https://www.npmjs.com/package/geoip-country)에 포함된 로컬 데이터로 추정합니다. 외부 조회 요청을 보내지 않으며 확인할 수 없으면 `ZZ`로 기록합니다. 프록시 구성에 맞게 `TRUST_PROXY`를 설정하고 국가 데이터 업데이트 시 패키지 버전과 잠금 파일을 함께 갱신합니다.
  - 서버는 국가 조회에 패키지에 포함된 데이터만 사용합니다. `geoip-country`의 별도 `updatedb` 스크립트는 보안 패치를 위해 지정한 `ip-address` 10에서 삭제된 `bigInteger()`를 호출하므로 사용하지 않습니다.
- **IP 보관**은 각 조회 시각부터 30일입니다. 만료된 IP는 조회에서 즉시 제외합니다. API 기동 시점과 이후 1분마다 단일 서버 또는 클러스터 1번 워커가 만료된 원문과 만료 시각을 지웁니다. 중단 중 만료된 건은 재기동 시 처리합니다. 페이지·국가·일자와 방문자 집계용 해시는 유지합니다.

This product includes GeoLite2 Data created by MaxMind, available from [MaxMind](https://www.maxmind.com/).

## 데이터베이스 스키마

### **마이그레이션**

신규 스키마는 `migrations/001_schema.sql`부터 순서대로 적용합니다. 초기 관리자 계정은 다음 환경 변수를 설정한 뒤 `npm run migrate`로 생성합니다.

```env
ADMIN_BOOTSTRAP_USERNAME=admin
ADMIN_BOOTSTRAP_EMAIL=admin@company.com
ADMIN_BOOTSTRAP_PASSWORD=StrongBootstrapPass!2026
```

기존 DB에서 신규 DB로 콘텐츠만 이전할 때는 기존 DB와 신규 DB를 분리해서 지정합니다.

```bash
SOURCE_DB_SCHEMA=portfolio_old TARGET_DB_SCHEMA=portfolio_new npm run migrate:content
```

콘텐츠 이전 대상은 프로필, 소셜 링크, 스킬, 프로젝트, 블로그, 태그, 경력, 관심사, 공개 설정입니다. 관리자 활동 로그, 문의 메시지, 조회 통계는 초기화합니다.

방문 통계는 API를 올리기 전에 MariaDB에 [011_visitor_stats.sql](migrations/011_visitor_stats.sql)과 [012_visitor_log_history.sql](migrations/012_visitor_log_history.sql)을 순서대로 적용합니다. 마이그레이션 이력을 관리하는 DB에서는 `npm run migrate`에 포함됩니다. 기존 스키마만 가져와 적용 이력이 불완전한 DB는 백업과 스키마 확인 후 필요한 SQL만 별도로 적용합니다. `event_id`가 있는 신규 기록과 `legacy_request_id`가 있는 이전 로그를 구분합니다. 두 ID가 모두 없는 기존 행은 집계에서 제외합니다.

#### 이전 로그 검증과 복원

[복원 도구](scripts/import-visitor-logs.ts)는 추려 둔 UTC 로그 전체를 표준 입력으로 받습니다. `--check`는 파싱과 건수만 확인하고 `--archive`는 원문 IP와 쿼리 문자열을 제거한 JSON을 출력합니다. `--apply`만 현재 환경 변수로 지정된 DB에 반영합니다. 마지막 인자는 백업에서 확인한 전체 요청 건수입니다.

```sh
gzip -dc "$RAW" | node --import tsx scripts/import-visitor-logs.ts --check raw "$COUNT"
gzip -dc "$RAW" | node --import tsx scripts/import-visitor-logs.ts --archive raw "$COUNT" | gzip > "$ARCHIVE"
gzip -dc "$RAW" | node --import tsx scripts/import-visitor-logs.ts --apply raw "$COUNT"
gzip -dc "$ARCHIVE" | node --import tsx scripts/import-visitor-logs.ts --check sanitized "$COUNT"
```

보관 권한을 제한하고 압축과 체크섬을 확인합니다. 도구는 원래 요청 시각부터 30일이 지난 원문 IP를 저장하지 않습니다. 같은 IP의 요청 ID 하나에서 그룹 키를 만들어 삭제 이후에도 고유 IP 수가 유지됩니다. 트랜잭션 안에서 백업 전체와 저장 결과를 대조합니다. 동일한 백업을 다시 적용하면 추가·갱신하지 않고, 일부만 일치하면 중단합니다. 복원 검증 후 원문이 있는 임시 백업을 폐기합니다. 이후에는 위 마지막 명령의 `--check`를 `--apply`로 바꿔 원문 IP 없이 통계를 복원할 수 있습니다.

전용 로컬 MariaDB가 있다면 `VISITOR_TEST_PORT=포트번호 npm run test:analytics`로 실제 SQL과 라우트를 검사할 수 있습니다. 테스트는 127.0.0.1의 지정 포트에 root로 접속해 임의 이름의 테스트 DB를 만들고 종료 시 해당 DB만 삭제합니다. 비밀번호가 필요하면 `VISITOR_TEST_PASSWORD`를 설정합니다.

### **주요 테이블**

| 테이블명           | 설명          | 주요 컬럼                                |
| ------------------ | ------------- | ---------------------------------------- |
| `personal_info`    | 개인 정보     | name, title, bio, email, avatar_url      |
| `social_links`     | 소셜 링크     | platform, url, icon, display_order       |
| `skills`           | 기술 스택     | name, proficiency_level, category_id     |
| `projects`         | 프로젝트      | title, description, demo_url, github_url |
| `open_source_contributions` | 오픈소스 기여 | repository, title, description, pr_url, status |
| `blog_posts`       | 블로그 포스트 | title, content, is_published, view_count |
| `tags`             | 태그          | name, slug, type, usage_count            |
| `tag_usage`        | 태그 사용처   | tag_id, content_type, content_id         |
| `admin_users`      | 관리자 계정   | username, password_hash, role            |
| `admin_sessions`   | 관리자 세션   | session_id, refresh_token_hash, revoked_at |
| `contact_messages` | 연락처 메시지 | name, email, message, is_read            |
| `site_settings`    | 사이트 설정   | key, value, type, is_public              |
| `visitor_stats`   | 공개 페이지별 방문 기록과 이전 상세 조회 요청 | page_url, visitor_id, event_id, legacy_request_id, legacy_ip_id, country, created_at, ip_address, ip_expires_at |

### **관계도**

```mermaid
erDiagram
    personal_info ||--o{ social_links : "has"
    skill_categories ||--o{ skills : "contains"
    projects ||--o{ project_images : "has"
    projects ||--o{ project_skills : "uses"
    skills ||--o{ project_skills : "used_in"
    projects ||--o{ tag_usage : "tagged_with"
    blog_posts ||--o{ tag_usage : "tagged_with"
    tags ||--o{ tag_usage : "applied_to"
    admin_users ||--o{ admin_activity_logs : "performs"
    admin_users ||--o{ admin_sessions : "owns"
```

## 보안 기능

### **인증 및 권한**

- **JWT 기반 인증**: Access Token (30분) + Refresh Token (12시간)
- **역할 기반 접근 제어**: super_admin, admin, editor
- **세분화된 권한**: 각 기능별 세밀한 권한 관리
- **세션 관리**: `admin_sessions`의 세션 ID와 리프레시 토큰 해시를 검증하고 로그아웃 시 세션을 폐기

### **보안 헤더**

- **Helmet.js**: XSS, CSRF, Clickjacking 방지
- **CORS**: 허용된 도메인만 접근 가능
- **Content Security Policy**: XSS 공격 방지

### **Rate Limiting**

- **일반 API**: 1분에 300회 요청
- **관리자 API**: 1분에 100회 요청
- **로그인 API**: 15분에 5회 시도
- **문의 API**: 15분에 5회 요청

### **입력 검증**

- **SQL 인젝션 방지**: Parameterized queries 사용
- **파일 업로드 보안**: 파일 타입 및 크기 제한
- **XSS 방지**: 입력 데이터 sanitization

## 성능 최적화

### **캐싱 전략**

- **Valkey**에서 로그인과 API 요청 한도, 조회수와 문의 중복 방지, 수신자별 메일 발송 한도를 공유합니다. 각 키는 기한이 지나면 만료됩니다. 관리자 모니터링에서는 기존 Redis 항목으로 연결을 확인합니다.
- **API 응답 캐시**는 공개 소셜 링크와 기존 공개 블로그 목록 캐시에만 적용합니다. 공개 글과 프로젝트의 상세 조회, 필터가 적용된 목록, 관리자 초안 조회는 DB에서 읽습니다. Next.js의 두 워커는 허용된 공개 조회 결과를 `portfolio:v1:web:*`에 최대 60초간 공유합니다. 브라우저의 콘텐츠 응답에는 기존 `no-store` 정책을 유지합니다.
- **관리자 저장** 시 [공개 캐시 미들웨어](middleware/public-content-write.ts)가 DB 변경 전에 `portfolio:v1:cache:revision`을 올리고 `portfolio:v1:cache:editing`에 요청별 식별자를 추가합니다. 겹친 저장이 모두 끝날 때까지 API와 웹은 응답 캐시를 우회합니다. 저장 도중 연결이 끊겨 식별자가 남아도 마지막 등록 후 5분이 지나면 만료됩니다. 1초 안에 변경을 알리지 못하면 DB 변경 전에 HTTP 503을 반환합니다.
- **관리자 캐시 초기화**도 같은 버전을 올려 웹과 API에 함께 반영됩니다. 이전 응답은 만료 시 정리하며 요청 제한과 중복 기록은 보존합니다.
- **HTTP 캐시**: 정적 파일 캐싱 헤더

### **데이터베이스 최적화**

- **인덱스 최적화**: 자주 조회되는 컬럼에 인덱스
- **쿼리 최적화**: N+1 문제 방지, JOIN 최적화
- **연결 풀링**: 데이터베이스 연결 재사용

### **압축 및 최적화**

- **Gzip 압축**: 응답 크기 70-90% 감소
- **이미지 최적화**: WebP 형식 지원
- **번들 최적화**: 불필요한 모듈 제거

## 배포 가이드

OCI에서는 [GitHub Actions](.github/workflows/portfolio-release.yml)가 API와 웹을 함께 검증하고 배포합니다. 각 저장소의 `PORTFOLIO_AUTO_DEPLOY`가 `true`이면 해당 `main` 변경 시 배포합니다. API는 systemd를 통해 `127.0.0.1:3333`에서 실행됩니다. 서버 초기화와 첫 배포는 Portfolio2 작업 폴더의 `deploy/ansible/README.md`를 따릅니다.

### **OCI의 Node.js 내장 클러스터**

두 systemd 서비스의 공통 실행 파일 `portfolio-node`는 릴리스에 [scripts/cluster.cjs](scripts/cluster.cjs)가 있으면 해당 스크립트에 기존 실행 인자를 전달합니다. 이전 릴리스에는 기존 단일 프로세스 실행 방식을 사용합니다. API와 웹은 각각 주 프로세스 하나와 워커 두 개로 실행됩니다. API의 DB 연결 상한은 워커당 15개입니다. 로그 파일은 워커 번호로 구분합니다.

API는 로컬 Valkey에 연결합니다. 연결 장애 시 공개 읽기 요청에는 워커별 임시 한도를 적용하며 캐시가 필요하면 DB에서 직접 읽습니다. 로그인, 관리자 요청 및 중복 처리를 막아야 하는 쓰기는 공유 상태를 확인할 수 없을 때 HTTP 503으로 응답합니다. 서비스 종료 시 API는 진행 중인 요청과 문의 알림을 최대 12초 동안 기다립니다.

로컬에서 `redis-server`를 PATH에 추가하거나 `VALKEY_SERVER`에 `valkey-server` 실행 파일 경로를 설정한 뒤 `npm run test:cluster`를 실행합니다. 이 검사는 별도 루프백 포트와 영속화가 꺼진 임시 저장소를 사용합니다. 클러스터 실행은 `node scripts/cluster.cjs --import tsx server.ts`로 확인할 수 있습니다.

### **PM2를 사용한 별도 배포**

저장소에 포함된 `ecosystem.config.cjs`는 PM2 cluster 모드로 서버를 실행합니다. 저사양 서버의 메모리 사용량을 줄이기 위해 기본 워커 수는 `1`이며, 운영 서버 자원에 맞춰 `PM2_INSTANCES=max` 또는 숫자로 조정할 수 있습니다.
PM2 npm 스크립트는 운영 서버에 전역 설치된 `pm2`를 사용합니다. 기본 PM2 홈을 공유하므로 `pm2 list`에서 프론트엔드와 백엔드 프로세스를 함께 확인할 수 있습니다.

```bash
# npm 캐시나 PM2 홈 디렉토리 권한 문제가 있을 때
sudo mkdir -p ~/.npm ~/.pm2
sudo chown -R "$(id -u):$(id -g)" ~/.npm ~/.pm2

# PM2 전역 설치
npm install -g pm2

# 의존성 설치
npm ci

# 로컬 PM2 기동 확인 (선택)
npm run pm2:start
npm run pm2:stop

# 운영 cluster 모드로 시작
npm run pm2:start:prod

# 프로세스 저장 (재부팅 시 자동 시작)
npm run pm2:save
npm run pm2:startup
```

```bash
# 모든 CPU 코어를 사용하고 싶을 때
PM2_INSTANCES=max npm run pm2:start:prod
```

PM2 구성을 따로 사용할 때는 내장 클러스터 실행기를 중첩하지 마세요. 여러 프로세스에서 요청 제한과 캐시를 공유하려면 `PORTFOLIO_VALKEY_PORT`에 로컬 Valkey 포트를 지정하세요.

`npm run pm2:start:prod`는 `NODE_ENV=production`으로 실행되므로 운영 환경 변수 검증을 통과해야 합니다. 특히 `JWT_SECRET`, `JWT_REFRESH_SECRET`은 32자 이상의 서로 다른 실제 값이어야 하고, `MY_HOST`는 운영 도메인 URL이어야 합니다.

### **Docker를 사용한 배포**

`Dockerfile`도 배포 환경별로 달라질 수 있어 예시만 제공합니다. [배포 가이드](./docs/DEPLOYMENT_GUIDE.md)의 Dockerfile 예시를 저장한 뒤 빌드하세요.

```bash
# Dockerfile 생성 후 이미지 빌드
docker build -t portfolio-server .

# 컨테이너 실행
docker run -d \
  --name portfolio-server \
  -p 3333:3333 \
  -v /path/to/.env:/app/.env \
  portfolio-server
```

### **Nginx 리버스 프록시**

```nginx
server {
    listen 443 ssl http2;
    server_name yourdomain.com;
    client_max_body_size 21m;

    ssl_certificate /path/to/ssl/certificate.crt;
    ssl_certificate_key /path/to/ssl/private.key;

    location / {
        proxy_pass http://localhost:3333;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    location ^~ /uploads/images/.media/ { return 404; }
    location /uploads/images/ {
        alias /var/www/portfolio-server/uploads/images/;
        expires 1y;
    }
}
```

자세한 배포 가이드는 [DEPLOYMENT_GUIDE.md](./docs/DEPLOYMENT_GUIDE.md)를 참고하세요.

## 원본 이미지 보관

- 먼저 `migrations/014_managed_images.sql`을 적용한다. `media_files`는 파일별 해시와 용량, 보관 기한을 관리하고 `media_usage`는 글, 프로젝트, 개인 정보, 설정별로 사용처를 기록한다. 외부 URL은 다운로드 입력으로만 쓴다.
- 웹과 API가 같은 `uploads/images/.media`를 읽어야 한다. 운영에서는 배포 경로와 분리된 `/srv/portfolio2/shared/uploads/images/.media`를 쓴다. 로컬 경로를 바꾸면 두 서비스에 같은 `PORTFOLIO_MEDIA_ROOT` 절대 경로를 설정한다. 공개 정적 파일 경로에 연결하지 않는다.
- 애니메이션 GIF는 H.264 인코더(libx264)가 있는 FFmpeg가 필요하다. 실행 경로는 `FFMPEG_PATH`, `/srv/portfolio2/shared/bin/ffmpeg`, PATH의 `ffmpeg` 순으로 결정한다. 실행 사용자의 임시 디렉터리에 쓰기 권한이 필요하다.
- 관리자 파일 권한이 있는 경우 JPEG, PNG, WebP, GIF 파일을 `POST /admin/upload/image`의 `image` 필드로 보낼 수 있다. 기본값은 파일당 20MiB이다. 관리자는 1~50MiB 범위에서 용량과 형식을 지정한다. 서버의 `UPLOAD_MAX_FILE_SIZE`를 지정하면 해당 상한도 적용된다. 프록시의 요청 한도는 별도이다.
- 관리자 저장 시 공개 HTTPS 이미지 주소를 한 번에 최대 32개, 합계 80MiB까지 가져온다. 가져오기와 무결성 확인을 통과한 뒤 본문과 이미지 참조를 함께 저장한다. 출처는 기록하지 않는다. 원본을 수정하지 않고 별도 WebP 미리보기, GIF용 Brotli 전송 파일, 애니메이션 재생용 MP4를 만든다.
- 원본과 파생 파일이 모두 정상이라면 같은 SHA-256의 이미지를 그대로 사용한다. 공개 요청마다 게시 상태를 확인한다. 초안, 비공개 글도 파일을 보관한다. 마지막 참조가 사라진 시각 또는 미사용 업로드 시각부터 7일 뒤 정리 대상이 된다. 정리 작업은 15분 간격으로 최대 25건씩 처리하며 삭제 직전에 실제 콘텐츠도 확인한다. 수동 삭제 API는 구형 업로드만 지원한다.
- DB와 공유 파일은 함께 백업하고 복구한다. 격리 DB 회귀 검사는 외부 접속을 차단한 테스트 MariaDB의 소켓을 `MEDIA_TEST_SOCKET`으로 지정한 뒤 `npm run test:media`로 실행한다.

## ‍ 개발 가이드

### **개발 환경 설정**

```bash
# 개발 의존성 설치
npm install --dev

# 개발 모드로 실행 (nodemon 사용)
npm run dev


# 로그 확인
tail -f logs/$(date +%Y-%m-%d).log
```

### **코딩 컨벤션**

- **ESLint**: 코드 품질 검사
- **Prettier**: 코드 포맷팅
- **JSDoc**: 함수 문서화
- **Swagger**: API 문서화

### **테스트**

```bash
# API 테스트 (예시)
curl -X GET http://localhost:3333/health
curl -X GET http://localhost:3333/public/posts
```

### **디버깅**

```bash
# 상세 로그 활성화
LOG_LEVEL=debug ENABLE_VERBOSE_LOGS=true npm run dev

# 느린 요청 기준 조정
SLOW_REQUEST_MS=500 npm run dev
```

## 모니터링

### **헬스체크**

```bash
# 서버 상태 확인
curl http://localhost:3333/health
```

응답 예시:

```json
{
  "status": "healthy",
  "timestamp": "2024-01-15T10:30:00.000Z",
  "uptime": "3600s"
}
```

메모리, 캐시, DB/Redis 상태 같은 상세 운영 정보는 인증이 필요한 `/monitoring/*` 엔드포인트에서 확인합니다.

### **로그 관리**

- **일별 로그 로테이션**: 자동으로 오래된 로그 압축/삭제
- **로그 레벨**: error, warn, info, debug
- **요청 추적**: 모든 응답에 `X-Request-Id`를 부여하고 관리자/변경/오류/느린 요청을 요약 기록
- **민감정보 보호**: password, token, secret 계열 필드는 로그 저장 전에 마스킹
- **상세 로그**: `ENABLE_VERBOSE_LOGS=true`일 때 공개 조회와 DB 성공 로그까지 추가 기록

## 기여하기

1. 작업 브랜치를 생성합니다. (`git checkout -b feature/my-change`)
2. 변경 사항을 커밋합니다. (`git commit -m 'feat: 변경 내용 요약'`)
3. 원격 브랜치로 push합니다. (`git push origin feature/my-change`)
4. GitHub에서 Pull Request를 생성합니다.

## 라이선스

이 프로젝트는 `package.json`의 `license` 필드 기준으로 MIT 라이선스를 사용합니다.

## 지원

- **이슈 트래커**: <https://github.com/seungwoo505/Portfolio2/issues>
- **운영/배포 문서**: [DEPLOYMENT_GUIDE.md](./docs/DEPLOYMENT_GUIDE.md)

---

## 추가 문서

- [ 관리자 시스템 가이드](./docs/ADMIN_GUIDE.md) - 관리자 인증 및 권한 관리
- [ 배포 가이드](./docs/DEPLOYMENT_GUIDE.md) - 프로덕션 배포 방법
- [ 로그 가이드](./docs/LOG_GUIDE.md) - 로깅 시스템 사용법
- [ 데이터베이스 문서](./docs/README-DB.md) - DB 설정 및 관리

## 버전 히스토리

- **v2.1.0** - AI 통합, 성능 최적화, 보안 강화
- **v2.0.0** - 관리자 시스템, JWT 인증, 권한 관리
- **v1.0.0** - 기본 포트폴리오/블로그 API
