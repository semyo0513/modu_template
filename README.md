# 모두의 서식 (modu_template)

> 📌 **GitHub Pages 주소(`semyo0513.github.io/modu_template`)는 짧은 주소 역할만 합니다.** 앱은 Google Apps Script에서 실행되며, 연결 방법은 [gas/README.md의 6번](gas/README.md#6-짧은-주소-github-pages-선택)을 보세요.

관리자가 **PDF나 이미지 문서**를 올리고 그 위에 **입력칸·서명칸을 드래그로 지정**해 배포하면,
사용자는 받은 주소로 접속해 **바로 문서에 글을 쓰고 서명한 뒤 제출**하는 웹앱입니다.
제출본은 PDF로 저장되고, 입력값은 CSV로 내려받을 수 있습니다.

```
관리자: 로그인 → 파일 업로드 / 구글 드라이브에서 불러오기 → 입력칸 드래그 지정 → 글꼴·크기 설정 → 배포
사용자: 주소 접속 → 문서에 바로 입력·서명 → 제출 → (선택) 작성본 PDF 내려받기
관리자: 제출 현황에서 PDF 확인 · CSV 내려받기
```

## 주요 기능

| 구분 | 기능 |
|---|---|
| 관리자 | 여러 관리자 계정, 최고 관리자/관리자 권한, 내 계정(이름·이메일·비밀번호 변경), 로그인 시도 제한 |
| 알림 | 제출될 때마다 지정한 이메일로 알림 (입력값 요약 + 작성본 PDF 첨부 선택) |
| 문서 불러오기 | PDF·PNG·JPG·WEBP 업로드(끌어다 놓기 지원), 구글 드라이브 선택창, 구글 드라이브 공유 링크 |
| 입력칸 종류 | 텍스트, 여러 줄 텍스트, 날짜(형식 선택·오늘 날짜 자동), 체크박스, 서명 |
| 편집 | 드래그로 만들기, 끌어서 이동, 모서리로 크기 조절, 방향키 미세 이동, 복제(Ctrl+D), 삭제(Del), 확대/축소, 자동 저장 |
| 글자 모양 | 문서 기본 글꼴·크기·색 + 칸별 글꼴·크기·색·정렬 재지정, 필수 여부, 최대 글자 수 |
| 글꼴 | 본고딕, 본명조, 나눔고딕, 나눔명조, 고운돋움, 고운바탕, 나눔손글씨 펜 (Google Fonts) |
| 배포 | 배포/배포 중지, 공유 주소 복사, 미배포 상태 미리보기(관리자만) |
| 사용자 화면 | 접속 즉시 문서 표시, 모바일 대응, 손가락/마우스 서명(펜 색·되돌리기), 같은 서명 다른 칸에 일괄 적용, 필수 항목 확인 |
| 제출 결과 | 입력 내용이 합성된 PDF 저장, 제출자 PDF 내려받기(설정), 관리자 제출 현황·CSV(엑셀 호환) |
| 권한 | 관리자는 자기 문서만, 최고 관리자는 전체 문서 열람·담당자 변경·관리자 계정 관리 |
| 기타 | 원본 파일 교체(입력칸 유지), 서식 복제, 업로드 파일 형식 검사, 보안 헤더(CSP) |

## 두 가지 운영 방식

| | **Google Apps Script 버전** ([gas/README.md](gas/README.md)) | **Node 서버 버전** (아래) |
|---|---|---|
| 비용 | 무료 | 서버 비용 (Render 등) |
| 데이터 위치 | 내 구글 드라이브·시트 | 서버 디스크 |
| 제출 현황 | 구글 시트 + 웹 화면 | 웹 화면 + CSV |
| 알림 메일 | Gmail (설정 불필요, 하루 약 100명) | SMTP 설정 필요 |
| 설치 | 코드 파일 1개 붙여넣기 | 서버 배포 |
| 주소 | `script.google.com/...` (GitHub Pages 짧은 주소 연결 가능) | 서버 주소·자체 도메인 |
| 추천 | 학교·소규모 (반/학년 단위) | 대규모, 짧은 주소·자체 도메인 필요 시 |

## 빠른 시작 (로컬)

Node.js **22.13 이상**이 필요합니다. (내장 SQLite 사용 → 별도 DB 설치 불필요)

```bash
git clone https://github.com/semyo0513/modu_template.git
cd modu_template
npm install
ADMIN_PASSWORD=원하는비밀번호 npm start
```

브라우저에서 `http://localhost:3000` 접속 → 아이디 `admin` / 설정한 비밀번호로 로그인합니다.

> `ADMIN_PASSWORD`를 지정하지 않으면 기본 비밀번호 `changeme`가 사용됩니다. 배포 전 반드시 바꾸세요.

## 관리자 여러 명

- 처음 실행할 때 `ADMIN_USERNAME` / `ADMIN_PASSWORD`로 **최고 관리자** 1명이 만들어집니다. (이 환경변수는 최초 1회만 쓰이고, 이후 비밀번호는 화면에서 바꿉니다.)
- 최고 관리자는 **[관리자 관리]** 에서 다른 선생님/담당자 계정을 추가하고 아이디·비밀번호를 전달합니다.

| 권한 | 할 수 있는 일 |
|---|---|
| 최고 관리자 | 모든 문서 보기·편집, 문서 담당자 변경, 관리자 추가·수정·삭제·비밀번호 재설정 |
| 관리자 | 자기가 만든 문서만 보기·편집·제출 현황 확인 |

- 관리자를 삭제해도 그 사람의 문서와 제출본은 지워지지 않고, 삭제한 최고 관리자에게 넘어옵니다.
- 비밀번호를 바꾸면 다른 기기의 로그인은 모두 끊깁니다. 비밀번호를 잊었다면 최고 관리자가 [관리자 관리]에서 재설정합니다.
- 기존(단일 관리자) 버전에서 업그레이드하면 기존 문서는 최초 최고 관리자에게 자동 배정됩니다.

## 제출 알림 메일

문서가 제출될 때마다 메일을 보냅니다. 받는 사람은 문서 편집 화면 오른쪽 **[제출 알림 메일]** 에서 정하며,
새 문서를 만들면 만든 관리자의 이메일([내 계정]에서 등록)이 자동으로 들어갑니다. 비워두면 보내지 않습니다.

서버에 SMTP 정보를 환경변수로 넣어야 동작합니다. **Gmail 예시:**

1. 보낼 Gmail 계정에서 [2단계 인증](https://myaccount.google.com/security)을 켭니다.
2. [앱 비밀번호](https://myaccount.google.com/apppasswords)를 만들어 16자리 비밀번호를 복사합니다.
3. 환경변수 설정:
   ```
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=465
   SMTP_USER=보내는계정@gmail.com
   SMTP_PASS=앱비밀번호16자리
   MAIL_FROM=모두의 서식 <보내는계정@gmail.com>
   APP_URL=https://배포주소
   ```
4. [내 계정] → **테스트 메일 보내기**로 확인합니다.

메일 발송이 실패해도 제출은 정상 처리됩니다(서버 로그에 실패 사유가 남습니다).
학교·기관 메일(네이버 웍스, 다음, Microsoft 365 등)도 해당 서비스의 SMTP 주소·포트를 넣으면 됩니다.

## 환경변수

`.env.example`을 참고하세요.

| 변수 | 설명 | 기본값 |
|---|---|---|
| `ADMIN_USERNAME` | 최초 최고 관리자 아이디 | `admin` |
| `ADMIN_PASSWORD` | 최초 최고 관리자 비밀번호 | `changeme` |
| `ADMIN_EMAIL` | 최초 최고 관리자 이메일 | – |
| `APP_URL` | 공개 주소 (알림 메일 링크용) | 요청 주소 |
| `TZ` | 시간대 | `Asia/Seoul` 권장 |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `MAIL_FROM` | 알림 메일 발송 | – (없으면 메일 끔) |
| `SESSION_SECRET` | 세션·영수증 링크 서명 키 | 자동 생성(`data/.secret`) |
| `PORT` | 포트 | `3000` |
| `DATA_DIR` | DB·원본·제출본 저장 폴더 | `./data` |
| `TRUST_PROXY` | 리버스 프록시 뒤에서 실행 시 `1` | – |
| `COOKIE_SECURE` | HTTPS 환경이면 `true` | – |
| `MAX_TEMPLATE_MB` | 업로드 최대 크기 | `30` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_API_KEY` / `GOOGLE_APP_ID` | 구글 드라이브 선택창용 | – |

## 구글 드라이브에서 불러오기

두 가지 방법이 있습니다.

1. **공유 링크 (설정 불필요)** — 드라이브에서 파일을 *링크가 있는 모든 사용자* 로 공유한 뒤 링크를 붙여넣습니다.
2. **드라이브 선택창 (권장)** — 관리자 본인 드라이브의 비공개 파일도 고를 수 있고, 구글 문서·슬라이드는 PDF로 변환해 가져옵니다.
   1. [Google Cloud Console](https://console.cloud.google.com/)에서 프로젝트를 만들고 **Google Picker API**, **Google Drive API**를 사용 설정합니다.
   2. *API 및 서비스 → 사용자 인증 정보* 에서
      - **API 키**를 만들고 → `GOOGLE_API_KEY`
      - **OAuth 클라이언트 ID(웹 애플리케이션)** 를 만들고, *승인된 자바스크립트 원본*에 배포 주소(예: `https://forms.example.com`, 로컬은 `http://localhost:3000`)를 추가 → `GOOGLE_CLIENT_ID`
   3. 프로젝트 **번호**(프로젝트 설정의 숫자) → `GOOGLE_APP_ID`
   4. OAuth 동의 화면에서 범위 `drive.file` 을 추가합니다. (선택한 파일에만 접근하는 최소 권한)

## 배포

데이터는 `DATA_DIR`의 SQLite 파일과 업로드 파일로 저장되므로 **영구 디스크**가 있는 환경에 배포하세요.

- **Docker**
  ```bash
  docker build -t modu-template .
  docker run -d -p 3000:3000 -v modu-data:/data \
    -e ADMIN_PASSWORD=비밀번호 -e TRUST_PROXY=1 -e COOKIE_SECURE=true modu-template
  ```
- **Render (추천)** — [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/semyo0513/modu_template)
  1. [render.com](https://render.com)에 GitHub 계정으로 가입하고, 이 저장소에 대한 접근을 허용합니다. (비공개 저장소이므로 필요)
  2. 위 버튼을 누르거나 *New → Blueprint* 에서 이 저장소를 고르면 `render.yaml`대로 웹 서비스와 1GB 디스크가 만들어집니다.
  3. 입력 창에 `ADMIN_PASSWORD`(필수), `ADMIN_EMAIL`, 메일을 쓸 경우 `SMTP_*`, `MAIL_FROM` 을 넣고 *Apply* 를 누릅니다.
  4. 배포가 끝나면 `https://modu-template-xxxx.onrender.com` 같은 주소가 나옵니다. 이 주소를 `APP_URL` 에 넣고 다시 배포합니다.
  5. 이후 `main` 브랜치에 push 하면 자동으로 다시 배포됩니다.

  > 영구 디스크는 Render 유료 플랜(Starter 이상, 요금은 Render 요금표 참고)부터 쓸 수 있습니다. 무료 플랜은 재시작 때 업로드·제출 데이터가 사라지므로 운영용으로 쓰지 마세요.
- **Railway / Fly.io / 개인 서버** — `npm ci && npm start`, 볼륨을 `DATA_DIR`에 연결.

HTTPS 뒤에서 운영할 때는 `TRUST_PROXY=1`, `COOKIE_SECURE=true`를 설정하세요.
데이터 백업은 `DATA_DIR` 폴더 전체를 복사하면 됩니다.

## 동작 방식

- 입력칸 위치는 페이지 크기 대비 **비율(0~1)** 로 저장되어 화면 크기·확대 비율과 관계없이 같은 자리에 표시됩니다.
- 글자 크기는 **문서 단위(PDF는 pt)** 로 저장되어, 화면에서도 결과 PDF에서도 같은 비율로 보입니다.
- 제출 시 브라우저가 각 페이지를 고해상도로 그린 뒤 입력값·서명을 합성하고, 서버가 이를 PDF로 묶어 저장합니다.
  한글 글꼴을 서버에 설치할 필요가 없고 화면에 보이던 모습 그대로 저장되는 대신, 결과 PDF의 글자는 이미지로 들어갑니다(텍스트 검색·복사 불가).
  입력값 자체는 DB에 따로 저장되어 제출 현황과 CSV에서 볼 수 있습니다.

## 폴더 구조

```
server.js              Express 서버 · API · PDF 생성
src/db.js              SQLite 스키마와 쿼리
src/auth.js            관리자 계정(scrypt 해시) · 로그인 · 세션 쿠키 · 권한
src/mailer.js          제출 알림 메일 (SMTP)
src/util.js            입력값 검증 · 파일 형식 검사
public/                화면 (login, admin, editor, fill, submissions, users, account)
public/static/js/      common(문서 렌더링·글자 그리기) · editor · fill · admin · drive(구글 선택창)
```

## API 요약

| 메서드 | 경로 | 설명 |
|---|---|---|
| POST | `/api/login`, `/api/logout` | 관리자 로그인/로그아웃 |
| GET/POST | `/api/admin/templates` | 서식 목록 / 업로드로 만들기 |
| POST | `/api/admin/templates/import-drive` | 드라이브에서 만들기 (`fileId`+`accessToken` 또는 `url`) |
| GET/PUT/DELETE | `/api/admin/templates/:id` | 서식 조회 / 저장(제목·입력칸·설정·배포) / 삭제 |
| PUT | `/api/admin/templates/:id/file` | 원본 파일 교체 |
| GET | `/api/admin/templates/:id/submissions(.csv)` | 제출 목록 / CSV |
| GET | `/api/admin/submissions/:id/pdf` | 제출본 PDF |
| GET | `/api/f/:slug`, `/api/f/:slug/file` | 사용자용 서식 정보·원본 |
| POST | `/api/f/:slug/submit` | 제출 |
