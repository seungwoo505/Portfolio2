# 017 공개 범위와 관리 기능 배포

이 절차는 016까지 적용한 MariaDB에 사용합니다. 배포 단위는 API와 웹 두 커밋입니다. 이름과 연락처, 원문, 자격 증명을 점검 로그에 남기지 않습니다.

## 1. 변경 전 확인

- 두 저장소의 현재 배포 커밋, 서버에 연결된 릴리스, 환경 파일과 미디어 경로를 기록합니다. 양쪽 `main` 푸시가 같은 워크플로를 시작합니다. 서로 다른 버전이 섞이지 않도록 두 저장소의 자동 배포를 잠시 끄고 기존 설정을 기록합니다.
- 배포 대상, 백업 위치, 복구 시간과 작업 창을 확인합니다. 편집과 신규 문의 등 쓰기를 중지하거나 복구 시점 이후의 쓰기를 보존할 수 있는 절차를 준비합니다. 운영에서 테스트 문의를 발송하거나 외부 요약을 실행할 필요는 없습니다.
- `schema_migrations`의 과거 이력이 실제 구조와 다를 수 있습니다. `personal_info`, `social_links`, `site_settings`, `projects`, `blog_posts`가 있고 아래 016 열이 모두 있는지 먼저 확인합니다. 열이 없거나 기존 `meta_title` 정의가 다르면 적용을 멈추고 차이를 확인합니다.

```sql
SELECT TABLE_NAME, COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE
FROM information_schema.COLUMNS
WHERE TABLE_SCHEMA = DATABASE() AND (
    (TABLE_NAME = 'projects' AND COLUMN_NAME IN ('is_operating','period_label','legacy_cover_file','meta_title'))
 OR (TABLE_NAME = 'skills' AND COLUMN_NAME = 'usage_example')
 OR (TABLE_NAME = 'blog_posts' AND COLUMN_NAME IN ('home_order','heading_mode'))
);
SELECT name, applied_at FROM schema_migrations
WHERE name IN ('016_managed_content.ts', '017_public_controls.ts');
SELECT setting_key, setting_type, is_public FROM site_settings
WHERE setting_key IN ('feature.content_seed_v1','feature.controls_seed_v1',
    'contact_email','feature.contact_phone','enable_blog','enable_projects','enable_contact_form');
SELECT COUNT(*) AS links, SUM(is_active = 1) AS visible_links FROM social_links;
```

## 2. 백업과 복원 확인

1. 서버의 보호된 설정 파일로 접속합니다. DB와 미디어, 이전 운영 환경 파일 및 릴리스 정보를 접근 제한된 위치에 따로 보관합니다. 백업 파일은 소스 저장소와 배포 압축 파일에서 제외합니다.
2. 모든 테이블, 트리거, 루틴과 이벤트를 포함하고 이진 값과 utf8mb4를 보존합니다. InnoDB는 `mariadb-dump --single-transaction --quick --hex-blob --triggers --routines --events --default-character-set=utf8mb4`를 사용할 수 있습니다. 다른 엔진이나 DDL 작업이 있으면 일관된 스냅샷을 확보합니다. 압축 파이프라인에서는 `pipefail`로 덤프 실패도 확인합니다.
3. 압축 무결성과 SHA-256을 확인하고 별도의 보호된 저장소에 복사합니다. 외부 접속과 발송이 차단된 별도 DB에 복원한 뒤 테이블별 행 수, 인덱스, 문자셋과 주요 데이터가 일치하는지 검증합니다. 관리 이미지 원본과 파생 파일의 복구 가능 여부도 확인합니다.
4. 복원본에서 아래 017 명령을 두 번 실행합니다. 두 번째 실행에서 데이터가 중복되거나 이미 지운 링크가 되살아나지 않아야 합니다. 복원이나 검증에 실패하면 운영 변경을 시작하지 않습니다.

## 3. 배포 환경 준비

`deploy/ansible`은 두 애플리케이션 저장소 밖에 있습니다. 작업 폴더의 변경 사항을 따로 보존해야 합니다. `roles/portfolio_host/tasks/actions.yml`은 환경 검증기의 `deployment` 모듈을 설치하고 `portfolio-release.yml`은 빌드에 포함된 공개 주소를 검사한 뒤 `frontend.env`를 구성합니다. 기존 운영 서버에서는 [배포 가이드](DEPLOYMENT_GUIDE.md)의 전체 전환용 `portfolio-bootstrap.yml` 절차로 수신기와 검증기를 먼저 갱신합니다. 템플릿을 반영하지 않으면 사용자 지정 도메인과 실행 환경이 달라질 수 있습니다.

두 GitHub 저장소의 호출 환경에 같은 공개 변수를 설정합니다. 현재 주소를 유지하면 기본값을 사용할 수 있습니다. HTTPS 원본에 경로, 끝 슬래시, 로그인 정보를 넣지 않습니다.

| GitHub 변수 | 웹에 전달할 값 | API의 대응 설정 |
| --- | --- | --- |
| `PORTFOLIO_SITE_URL` | `NEXT_PUBLIC_SITE_URL`, 기본 `https://noonday.io` | `PUBLIC_SITE_URL` 및 `MY_HOST` 또는 `CORS_ADDITIONAL_ORIGIN` |
| `PORTFOLIO_PUBLIC_API_URL` | `NEXT_PUBLIC_API_URL`, 기본 `https://api.noonday.io` | `PUBLIC_API_URL` |
| `PORTFOLIO_BUILD_API_URL` | 빌드 중에만 사용. 생략하면 공개 API 사용 | 실행 시 내부 API는 서버의 로컬 주소를 유지 |
| `PORTFOLIO_LEGACY_MEDIA_ORIGINS` | `NEXT_PUBLIC_LEGACY_MEDIA_ORIGINS` | `LEGACY_MEDIA_ORIGINS`, 기본 `https://noonday.io` |
| `PORTFOLIO_IMAGE_ORIGINS` | `NEXT_PUBLIC_IMAGE_ORIGINS` | 이미지 최적화에 허용할 추가 출처만 지정 |

- 출처 목록은 각각 최대 10개이며 쉼표로 구분합니다. 이미지 주소에 사용 중인 이전 도메인은 허용 목록에 남겨 둡니다. 새 주소를 쓸 때도 기존 데이터 전체를 일괄 변경할 필요는 없습니다.
- 서버의 `Portfolio-ENV`에서 일반 변수는 `API_OPTIONS`로 바꿉니다. 메일 설정은 `CONTACT_SMTP_HOST`, `CONTACT_SMTP_PORT`, `CONTACT_MESSAGE_ID_DOMAIN`입니다. 기본 포트는 587이며 465는 연결 시 TLS를 사용합니다. Message-ID의 기본 도메인은 공개 API의 호스트 이름입니다.
- SMTP 자격 증명은 서버의 `/etc/portfolio2/contact-mail.json`, API 키는 서버 자격 증명 관리 경로에만 둡니다. 사본의 답장 주소는 담당자 주소이므로 사본 사용 전 공개 가능한 주소인지 확인합니다.

## 4. 이관과 배포

서버에서 대상 연결 환경을 확인하고 검증한 API 커밋의 `portfolio-server`에서 실행합니다. 이력에 누락된 초기 설치 파일이 있어도 전체 마이그레이션을 실행하지 않습니다.

```sh
npm run setup:db -- --only 017_public_controls.ts
```

`projects.meta_title VARCHAR(300) NULL` 추가는 자동 커밋됩니다. 이후 연락처·소셜 링크 이관, 이전 별칭 비공개 처리, 스위치 정규화와 `feature.controls_seed_v1` 저장은 하나의 트랜잭션입니다. 기존 연락처 설정은 비어 있어도 유지합니다. 미등록 연락처는 비공개로 옮기고, 중복 플랫폼·주소와 기존 비활성 링크는 덮어쓰지 않습니다. 기존 공개 프로필의 유효한 주소 또는 공개된 이전 설정만 링크 후보가 됩니다. 이관 후 공개 링크 목록을 확인합니다.

```sql
SELECT COUNT(*) AS applied FROM schema_migrations WHERE name = '017_public_controls.ts';
SELECT COUNT(*) AS seeded FROM site_settings
WHERE setting_key = 'feature.controls_seed_v1' AND is_public = 0;
SELECT COUNT(*) AS old_public_keys FROM site_settings
WHERE is_public = 1 AND (
    (setting_key REGEXP '^(personal_|intro_|social_)' AND setting_key <> 'personal_bio')
 OR setting_key IN ('github_url','linkedin_url','twitter_url','instagram_url')
);
```

위 세 값은 각각 1, 1, 0이어야 합니다. 글·프로젝트·관리자 수와 기존 내용이 보존됐는지 확인합니다. 새 열과 구조를 확인한 뒤 두 커밋을 함께 검증합니다. 한 저장소의 배포만 활성화해 해당 `main`의 배포 워크플로를 수동 실행합니다. 선택된 API와 웹 커밋 및 OCI 전환 결과를 확인한 뒤 기존 자동 배포 설정을 복구합니다.

## 5. 적용 확인과 복구

- 전환 직후 공용 캐시의 이전 응답이 남지 않았는지 확인합니다. 필요한 경우 포트폴리오의 공개 캐시 버전만 갱신합니다. 다른 서비스와 공유하는 저장소의 전체 키를 지우지 않습니다.
- `/health`, `/public/projects?limit=1`, `/public/settings`, `/public/profile`, `/public/social-links`와 웹 홈을 확인합니다. 이전 연락처 별칭, 비공개 링크, 메일·AI 설정과 보안 설정이 응답에 없어야 합니다.
- 공개 상태에 따라 메뉴·목록·상세·태그·사이트맵과 RSS를 확인합니다. 꺼진 섹션은 목록이 비고 상세는 404입니다. RSS는 블로그와 RSS가 모두 공개될 때만 200이며 점검 중에는 503입니다. 기존에 내려받은 파일이나 외부 캐시까지 즉시 회수되는 것은 아닙니다.
- 제목과 검색용 제목, 기본 공유 이미지, 입력 안내와 담당자 알림 설정을 확인합니다. 실제 공개 범위 변경과 충돌 시험은 격리 환경에서 진행합니다.
- 오류가 생기면 공개 접근을 제한하고 양쪽 서비스를 직전의 호환되는 릴리스로 함께 되돌립니다. 이전 코드가 과거 연락처를 다시 노출할 수 있으므로 공개 응답을 재검사한 뒤 접근을 재개합니다. 새 열, 이관 표시와 이력은 삭제하지 않습니다.
- DB 변경까지 복구해야 한다면 쓰기를 중단하고 실패 시점 데이터와 신규 문의를 보존합니다. 검증된 백업을 별도 DB에 복원한 뒤 신규 데이터를 대조하고, 대응하는 미디어와 환경 설정까지 확인한 다음 전환합니다. 자동 롤백은 DB와 파일을 되돌리지 않습니다.
