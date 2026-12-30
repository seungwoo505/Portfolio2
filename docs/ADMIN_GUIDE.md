#  관리자 시스템 가이드

완전한 관리자 인증 및 권한 관리 시스템이 구현되었습니다.

##  **관리자 시스템 구조**

###  **데이터베이스 테이블**

- `admin_users` - 관리자 계정 관리
- `admin_sessions` - JWT 세션 관리
- `admin_activity_logs` - 모든 관리자 활동 로그
- `admin_permissions` - 세분화된 권한 정의
- `admin_role_permissions` - 역할별 권한 할당
- `admin_user_permissions` - 관리자별 권한 할당

###  **관리자 역할 (Role)**

- **`super_admin`** - 모든 권한 (관리자 계정 관리 포함)
- **`admin`** - 일반 관리 권한 (컨텐츠 관리)
- **`editor`** - 편집 권한만 (블로그/프로젝트 수정)

###  **권한 시스템**

세분화된 권한으로 각 기능별 접근 제어:

#### 블로그 권한

- `blog.create` - 블로그 포스트 생성
- `blog.read` - 블로그 포스트 조회 (비공개 포함)
- `blog.update` - 블로그 포스트 수정
- `blog.edit` - 블로그 포스트 편집 기능
- `blog.delete` - 블로그 포스트 삭제
- `blog.publish` - 블로그 포스트 발행/발행취소

#### 프로젝트 권한

- `projects.create` - 프로젝트 생성
- `projects.read` - 프로젝트 조회
- `projects.update` - 프로젝트 수정
- `projects.delete` - 프로젝트 삭제

#### 기타 권한

- `contacts.read` - 연락처 메시지 조회
- `contacts.update` - 연락처 메시지 상태 변경
- `settings.read` - 사이트 설정 조회
- `settings.update` - 사이트 설정 수정
- `dashboard.read` - 대시보드 접근
- `logs.read` - 관리자 활동 로그 조회
- `files.create` - 업로드 파일 생성
- `files.delete` - 업로드 파일 삭제
- `personal_info.read` - 개인 정보 조회
- `personal_info.update` - 개인 정보 수정
- `social_links.read` - 소셜 링크 조회
- `social_links.create` - 소셜 링크 생성
- `social_links.update` - 소셜 링크 수정
- `social_links.delete` - 소셜 링크 삭제
- `experiences.read/create/update/delete` - 경력 조회/생성/수정/삭제
- `interests.read/create/update/delete` - 관심사 조회/생성/수정/삭제

##  **API 엔드포인트**

###  **인증 관련**

```bash
# 관리자 로그인
POST /admin/login
{
    "username": "<관리자 사용자명>",
    "password": "<관리자 비밀번호>"
}

# 로그아웃
POST /admin/logout
# Headers: Authorization: Bearer <token>

# 액세스 토큰 재발급
POST /admin/refresh
{
    "refreshToken": "<refresh-token>"
}

# 내 정보 조회
GET /admin/me
# Headers: Authorization: Bearer <token>

# 비밀번호 변경
PUT /admin/password
{
    "oldPassword": "CurrentStrongPass!2026",
    "newPassword": "NewStrongPass!2026"
}
```

###  **관리자 계정 관리 (super_admin 전용)**

```bash
# 모든 관리자 조회
GET /admin/users

# 새 관리자 생성
POST /admin/users
{
    "username": "newadmin",
    "email": "admin@company.com",
    "password": "StrongAdminPass!2026",
    "full_name": "관리자 이름",
    "role": "admin"
}

# 관리자 정보 수정
PUT /admin/users/:id
{
    "full_name": "수정된 이름",
    "role": "editor",
    "is_active": true
}
```

###  **대시보드 및 통계**

```bash
# 대시보드 메인 통계
GET /admin/dashboard

# 활동 로그 조회
GET /admin/logs?limit=50&page=1

# 활동 통계
GET /admin/logs/stats?days=30
```

###  **블로그 관리**

```bash
# 모든 포스트 조회 (비공개 포함)
GET /admin/blog/posts?limit=20&page=1

# 포스트 상세 조회
GET /admin/blog/posts/slug/:slug

# 포스트 수정
PUT /admin/blog/posts/slug/:slug

# 포스트 발행/발행취소
PUT /admin/blog/posts/slug/:slug/publish
{
    "is_published": true
}

# 포스트 추천/추천해제
PUT /admin/blog/posts/slug/:slug/featured
{
    "is_featured": true
}

# 포스트 삭제
DELETE /admin/blog/posts/slug/:slug
```

###  **편집기 요약 및 키워드 생성**

블로그와 프로젝트 편집기에서 작성한 본문으로 요약이나 검색용 키워드를 생성할 수 있습니다. `POST /admin/ai/summarize` 요청에 `includeKeywords`를 `true`로 지정하면 요약과 키워드를 함께 반환합니다. OpenAI 연동 시 이 작업은 Responses API 호출 한 번으로 처리합니다. 키워드만 필요하면 `POST /admin/ai/keywords`를 사용합니다.

서버에 OpenAI 키가 없거나 OpenAI 요청에 실패하면 서버의 로컬 처리 결과를 반환합니다. AI 처리 제한인 `AI_ROUTE_TIMEOUT`이 먼저 만료되면 HTTP `504`로 응답합니다. 전체 요청의 미들웨어 제한인 `AI_REQUEST_TIMEOUT`이 먼저 만료되면 HTTP `408`로 응답합니다. [OpenAI 배포 설정](./DEPLOYMENT_GUIDE.md#openai-연동)

관리자는 **사이트 콘텐츠 → AI 작성 도구**에서 외부 AI에 전달하는 요약과 키워드 추출 지침을 각각 2,000자 이내로 편집할 수 있습니다. 요약 길이(30~500자), 키워드 수와 기술 사전, 우선 단어, 대체 키워드, 모델 이름을 편집합니다. 글 작성자는 `GET /admin/ai/options`에서 요약 길이와 외부 서비스 설정 여부만 받습니다. 외부 처리와 로컬 처리에 모두 선택한 기술 태그를 반영합니다.

프로젝트는 요약과 한 줄 소개를 모두 비우면 조회할 때 본문을 **사이트 콘텐츠 → 프로젝트·블로그**에 설정한 길이로 요약합니다. 본문도 없는 이전 프로젝트에는 검색 설명을 활용합니다.

글과 프로젝트의 검색용 제목은 최대 300자입니다. 편집기에서 검색용 제목과 설명을 비워 두면 화면 제목과 요약이 바뀔 때 함께 바뀝니다. 별도로 작성한 검색 문구는 본문과 화면 제목을 바꿔도 유지됩니다.

###  **프로필 및 소셜 링크 관리**

**개인정보 관리**에서 이름·직책·한 줄 소개·소개 본문·위치·사진·이력서를 편집합니다. 연락처는 **사이트 설정 → 연락처**에서 관리합니다. 이메일, 전화번호와 소셜 주소를 `PUT /admin/personal-info`에 포함하면 400 응답을 받습니다.

**사이트 설정 → 소셜 미디어**에서 플랫폼 이름과 웹 주소를 등록하고 공개 여부와 순서를 정합니다. 링크별로 저장하며 설정 화면 하단의 저장 버튼을 누를 필요가 없습니다. 같은 순서값인 경우 먼저 등록한 링크부터 표시합니다. 첫 번째 공개 GitHub 링크는 홈과 프로젝트에도 표시됩니다. 소셜 링크별로 조회·추가·수정·삭제 권한을 확인합니다.

```bash
# 개인 정보 조회
GET /admin/personal-info

# 개인 정보 수정
PUT /admin/personal-info

# 소셜 링크 조회
GET /admin/social-links

# 소셜 링크 생성
POST /admin/social-links

# 소셜 링크 수정
PUT /admin/social-links/:id

# 소셜 링크 삭제
DELETE /admin/social-links/:id
```

###  **연락처 관리**

```bash
# 모든 메시지 조회
GET /admin/contacts?limit=50&unread=true

# 메시지 읽음 처리
PUT /admin/contacts/:id/read
```

###  **사이트 설정**

```bash
# 모든 설정 조회
GET /admin/settings

# 설정 업데이트
PUT /admin/settings
{
    "settings": {
        "site_title": {
            "value": "새 사이트 제목",
            "type": "string",
            "is_public": true
        }
    }
}
```

**사이트 설정**에서 항목별 공개 범위와 기능의 사용 여부를 편집합니다. ‘비공개’로 저장한 값은 공개 설정 API가 반환하지 않습니다. 블로그·프로젝트·검색·애니메이션·검색엔진·문의 폼 사용 여부는 공개 화면에 그대로 적용합니다. 과거 미지원 기능의 값은 ‘이전 저장값 보기’에서 확인합니다.

**사이트 콘텐츠**에서는 홈 구성, 소개와 브랜드, 목록의 기본 정렬과 표시 항목, 상태 색상, 자동 요약 길이, 댓글·문의·오류 안내, 메뉴와 푸터, 기술 별칭을 편집할 수 있습니다. 화면 문구 옆 ‘기본값’을 누른 뒤 변경 사항을 저장하면 기본 안내로 돌아갑니다. 홈에서 켜 둔 유일한 영역이 비활성화되어도 소개로 이동할 수 있습니다. 개별 글의 발행 상태와 방문자가 직접 지정한 목록 정렬은 유지합니다.

일반 설정은 변경한 키만 보냅니다. API 클라이언트는 조회한 `revision`을 해당 키에 넣고, 새 설정은 `null`을 사용합니다. 저장 응답의 `data.revisions`에서 변경한 키의 버전을 갱신합니다. `page_content`는 이전 저장 문구를 `base`로 보내며, 서로 다른 문구를 변경한 경우 서버가 병합합니다. 409가 오면 이번 요청 전체가 취소됩니다. 입력을 복사하고 새로고침해 최신 값과 비교하세요.

| 메뉴 | 설정과 동작 |
| --- | --- |
| 연락처 | 이메일, 전화번호와 주소를 따로 저장합니다. 공개한 값만 방문자에게 보입니다. |
| 소셜 미디어 | 임의 플랫폼의 링크를 추가·수정·삭제하고 공개 여부와 순서를 지정합니다. |
| 기능 설정 | 블로그나 프로젝트를 끄면 홈과 메뉴에서 관련 링크가 사라집니다. 공개 목록은 비고 상세·조회수 경로는 404가 됩니다. 댓글을 받으려면 블로그를 공개하고 댓글에서 ‘공개’와 ‘사용’을 선택합니다. 점검 모드를 켜면 방문자에게 안내가 보이며 관리자는 같은 탭에서 해제할 수 있습니다. |
| 디자인 | 주 색상, 보조 색상, 글꼴과 기본 화면 모드를 설정합니다. 방문자가 직접 선택한 화면 모드를 우선합니다. 색상 칸을 비우면 기본 색상으로 돌아갑니다. |
| 기타 | 공개 블로그에서 RSS를 공개하고 사용하면 `/rss.xml`에 최근 글을 1~50개까지 표시합니다. 기본값은 20개입니다. 제목과 설명, 본문 자동 요약 길이(기본 240자)는 사이트 콘텐츠의 프로젝트·블로그에서 바꿉니다. 직접 쓴 요약은 유지됩니다. |
| 보안 | 로그인 실패 허용 횟수, 세션 최대 시간, 새로 올릴 수 있는 이미지 형식과 내 계정의 2단계 인증을 관리합니다. |

**사이트 콘텐츠 → 문의 메일**에서 문의자 사본과 담당자 알림을 각각 켜고 끕니다. 두 주소와 제목·본문을 확인하세요. 담당자 이메일은 문의자에게 보내는 사본의 답장 주소입니다. 서버에 SMTP 계정이 없거나 발송을 꺼도 문의는 저장됩니다. 사본 안내는 사본 발송이 설정되고 서버에 전송 수단이 있을 때만 표시합니다. 발송 성공 여부는 메일 서비스에서 별도로 확인합니다.

**관리자 → 댓글 관리**에서 승인 대기, 승인됨, 숨김 목록을 확인합니다. 댓글은 승인 후에만 공개 글에 표시됩니다. 블로그 발행 권한(`blog.publish`)이 있어야 검토할 수 있고, 삭제하려면 `blog.delete`도 필요합니다. 댓글을 끄면 저장된 내용은 유지됩니다. 글 자체를 삭제하면 연결된 댓글도 삭제됩니다.

##  **보안 기능**

### **1. JWT 토큰 인증**

- Access Token 30분 만료, Refresh Token 12시간 만료
- `admin_sessions`에 세션 ID와 리프레시 토큰 해시 저장
- 모든 관리자 요청에서 JWT 서명, 발급 IP, 서버 저장 세션 상태를 함께 검증
- 로그아웃 시 세션의 `revoked_at`을 기록해 이후 토큰 사용 차단

### **2. 계정 보안**

- bcryptjs 패스워드 해싱 (네이티브 의존성 없음)
- 계정별 연속 실패를 3~10회로 설정할 수 있으며 기본값은 5회입니다. 한도에 도달하면 30분 동안 잠깁니다. 접속 요청 제한은 별도로 적용됩니다.
- 세션 최대 시간은 로그인 시점부터 5~720분입니다. 0이면 기존 토큰 만료 정책을 유지합니다. 현재 로그인에도 적용되며 갱신해도 최초 로그인 시각은 유지됩니다.
- 업로드할 수 있는 이미지 형식은 JPEG, PNG, GIF, WebP 중 하나 이상을 선택합니다. 기존 이미지는 유지합니다.

#### 내 계정에 인증 앱 등록

1. **관리자 → 설정 → 보안 → 인증 앱 등록하기**에서 현재 비밀번호를 입력합니다.
2. **QR 코드 받기**를 누르고 같은 화면에서 10분 안에 인증 앱의 6자리 코드를 확인합니다. 취소하면 해당 세션의 임시 등록 정보만 지웁니다.
3. **코드 확인 후 등록**을 누르면 이 계정의 다른 로그인 세션이 종료됩니다. 이때 한 번만 표시되는 일회용 복구 코드 8개를 별도로 보관하세요.
4. 다음 로그인에서 비밀번호 확인 후 인증 앱 코드 또는 사용하지 않은 복구 코드를 입력합니다. 해제할 때도 현재 비밀번호와 코드가 필요합니다.

`GET /admin/two-factor`는 본인의 등록 상태와 남은 복구 코드 개수를 반환합니다. `POST /admin/two-factor`에서 `setup`, `cancel`, `enable`, `disable`을 사용합니다. `POST /admin/login`에서 HTTP 401과 `needsOtp: true`를 받으면 같은 로그인 정보에 `otp`를 추가해 다시 요청합니다. 코드 입력 대기는 로그인 실패 횟수에 포함하지 않습니다.

### **3. 활동 로그**

- 모든 관리자 활동 자동 기록
- IP 주소, User-Agent 정보 저장
- 상세한 액션 및 리소스 정보

### **4. 권한 기반 접근 제어**

- 세분화된 권한 시스템
- 역할 기반 접근 제어
- 미들웨어를 통한 자동 권한 검증

##  **사용법**

### **1. 서버 설정**

환경 변수에 JWT 시크릿과 초기 관리자 계정 정보를 설정합니다:

```env
JWT_SECRET=generate-a-64-character-random-access-secret
JWT_REFRESH_SECRET=generate-a-different-64-character-random-refresh-secret
ADMIN_BOOTSTRAP_USERNAME=admin
ADMIN_BOOTSTRAP_EMAIL=admin@company.com
ADMIN_BOOTSTRAP_PASSWORD=StrongBootstrapPass!2026
```

### **2. 데이터베이스 초기화**

마이그레이션으로 관리자 테이블과 기본 권한을 생성합니다:

```bash
npm run migrate

# 서버 코드에서 사용하는 권한명과 역할 매핑 동기화
mysql -u user -p portfolio_db < migrations/manual/sync-admin-permissions.sql
```

### **3. 의존성 설치**

```bash
npm install bcryptjs jsonwebtoken
```

### **4. 초기 관리자 계정**

초기 `super_admin` 계정은 마이그레이션 실행 시 `ADMIN_BOOTSTRAP_USERNAME`, `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_PASSWORD` 환경 변수로 생성됩니다.

- 기본 계정/기본 비밀번호는 제공하지 않습니다.
- `ADMIN_BOOTSTRAP_PASSWORD`는 운영에서 추측 불가능한 12자 이상, UTF-8 기준 72바이트 이하의 값으로 설정해야 합니다. 관리자 비밀번호 생성·변경과 로그인에도 72바이트 제한을 적용합니다.
- 운영 서버 최초 로그인 후 비밀번호를 다시 변경하고, 불필요한 bootstrap 환경 변수는 제거하는 것을 권장합니다.

##  **프론트엔드 연동**

### **Next.js 관리자 페이지 예시**

```javascript
// pages/admin/login.js
import { useState } from "react";
import { useRouter } from "next/router";

export default function AdminLogin() {
  const [credentials, setCredentials] = useState({
    username: "",
    password: "",
  });
  const router = useRouter();

  const handleLogin = async (e) => {
    e.preventDefault();

    try {
      const response = await fetch("/admin/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(credentials),
      });

      const result = await response.json();

      if (result.success) {
        // 토큰 저장
        localStorage.setItem("admin_token", result.data.token);
        router.push("/admin/dashboard");
      } else {
        alert(result.message);
      }
    } catch (error) {
      console.error("Login error:", error);
    }
  };

  return (
    <form onSubmit={handleLogin}>
      <input
        type="text"
        placeholder="사용자명"
        value={credentials.username}
        onChange={(e) =>
          setCredentials({ ...credentials, username: e.target.value })
        }
      />
      <input
        type="password"
        placeholder="비밀번호"
        value={credentials.password}
        onChange={(e) =>
          setCredentials({ ...credentials, password: e.target.value })
        }
      />
      <button type="submit">로그인</button>
    </form>
  );
}
```

### **API 호출 헬퍼**

```javascript
// lib/admin-api.js
const API_BASE =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:3333/admin";

const getAuthHeader = () => {
  const token = localStorage.getItem("admin_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
};

export const adminApi = {
  // 인증
  login: (credentials) =>
    fetch(`${API_BASE}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
    }).then((r) => r.json()),

  logout: () =>
    fetch(`${API_BASE}/logout`, {
      method: "POST",
      headers: getAuthHeader(),
    }).then((r) => r.json()),

  // 대시보드
  getDashboard: () =>
    fetch(`${API_BASE}/dashboard`, {
      headers: getAuthHeader(),
    }).then((r) => r.json()),

  // 블로그 관리
  getBlogPosts: (params = {}) => {
    const query = new URLSearchParams(params);
    return fetch(`${API_BASE}/blog/posts?${query}`, {
      headers: getAuthHeader(),
    }).then((r) => r.json());
  },

  publishPost: (postId, isPublished) =>
    fetch(`${API_BASE}/blog/posts/${postId}/publish`, {
      method: "PUT",
      headers: { ...getAuthHeader(), "Content-Type": "application/json" },
      body: JSON.stringify({ is_published: isPublished }),
    }).then((r) => r.json()),

  // 연락처 관리
  getContacts: (params = {}) => {
    const query = new URLSearchParams(params);
    return fetch(`${API_BASE}/contacts?${query}`, {
      headers: getAuthHeader(),
    }).then((r) => r.json());
  },

  markContactRead: (contactId) =>
    fetch(`${API_BASE}/contacts/${contactId}/read`, {
      method: "PUT",
      headers: getAuthHeader(),
    }).then((r) => r.json()),
};
```

##  **모니터링 및 로그**

### **활동 로그 분석**

- 일별/주별/월별 활동 통계
- 관리자별 활동 내역
- 리소스별 접근 패턴
- 실패한 로그인 시도 추적

### **보안 모니터링**

- 비정상적인 로그인 패턴 감지
- 권한 오남용 탐지
- 계정 잠금 알림

##  **확장 가능성**

이 시스템은 다음과 같이 확장할 수 있습니다:

1. **2FA 인증** - Google Authenticator 연동
2. **IP 화이트리스트** - 특정 IP에서만 접근 허용
3. **세션 관리** - 동시 로그인 제한
4. **알림 시스템** - 중요 활동 시 이메일/Slack 알림
5. **API Rate Limiting** - 관리자별 요청 제한

이 관리자 시스템으로 포트폴리오 사이트의 모든 컨텐츠를 안전하고 효율적으로 관리할 수 있습니다!
