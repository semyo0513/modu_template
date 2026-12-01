# 모두의 서식 (modu_template)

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
| 관리자 | 아이디·비밀번호 로그인 (세션 12시간, 로그인 시도 제한) |
| 문서 불러오기 | PDF·PNG·JPG·WEBP 업로드(끌어다 놓기 지원), 구글 드라이브 선택창, 구글 드라이브 공유 링크 |
| 입력칸 종류 | 텍스트, 여러 줄 텍스트, 날짜(형식 선택·오늘 날짜 자동), 체크박스, 서명 |
| 편집 | 드래그로 만들기, 끌어서 이동, 모서리로 크기 조절, 방향키 미세 이동, 복제(Ctrl+D), 삭제(Del), 확대/축소, 자동 저장 |
| 글자 모양 | 문서 기본 글꼴·크기·색 + 칸별 글꼴·크기·색·정렬 재지정, 필수 여부, 최대 글자 수 |
| 글꼴 | 본고딕, 본명조, 나눔고딕, 나눔명조, 고운돋움, 고운바탕, 나눔손글씨 펜 (Google Fonts) |
| 배포 | 배포/배포 중지, 공유 주소 복사, 미배포 상태 미리보기(관리자만) |
| 사용자 화면 | 접속 즉시 문서 표시, 모바일 대응, 손가락/마우스 서명(펜 색·되돌리기), 같은 서명 다른 칸에 일괄 적용, 필수 항목 확인 |
| 제출 결과 | 입력 내용이 합성된 PDF 저장, 제출자 PDF 내려받기(설정), 관리자 제출 현황·CSV(엑셀 호환) |
| 기타 | 원본 파일 교체(입력칸 유지), 서식 복제, 업로드 파일 형식 검사, 보안 헤더(CSP) |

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

## 환경변수

`.env.example`을 참고하세요.

| 변수 | 설명 | 기본값 |
|---|---|---|
| `ADMIN_USERNAME` | 관리자 아이디 | `admin` |
| `ADMIN_PASSWORD` | 관리자 비밀번호 | `changeme` |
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
- **Render** — 저장소를 연결하면 `render.yaml`로 서비스와 디스크가 만들어집니다. 대시보드에서 `ADMIN_PASSWORD`만 입력하세요.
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
src/auth.js            관리자 로그인 · 세션 쿠키 · 영수증 토큰
src/util.js            입력값 검증 · 파일 형식 검사
public/                화면 (login, admin, editor, fill, submissions)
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
