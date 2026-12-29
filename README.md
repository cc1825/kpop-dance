# K-POP 댄스 연습 · K-POP Dance Studio

K-POP 댄스 챌린지 · 거울모드 안무 · 기초 루틴 영상을 골라, **내 카메라와 2분할로 같이 녹화하며** 따라 하는 무료 댄스 연습 웹앱입니다.
빌드 도구·API 키·유료 서비스 없이 **정적 HTML/CSS/JS** 만으로 동작합니다.

| 버전 | 주소 | 영상 플랫폼 |
|---|---|---|
| 한국어 (KR) | https://cc1825.github.io/kpop-dance/ | **YouTube** (IFrame Player API) |
| 중국어 간체 (ZH) | https://cc1825.github.io/kpop-dance/zh/ | **Bilibili B站** (`player.bilibili.com`) |

- 저장소: https://github.com/cc1825/kpop-dance (배포 브랜치 `gh-pages`, 소스 `main` 동일)
- 언어 전환: 헤더 우측 `中文 / 한국어`, 또는 URL 로 바로 진입 — `/?lang=zh` → `/zh/`, `/zh/?lang=ko` → `/`
- 테마 2종(헤더의 달/해 토글, `localStorage` 유지):
  1. **Dark Studio · Neon Practice Room** (기본) — 차콜/네이비 + 마젠타·일렉트릭 시안
  2. **Light Minimal Studio** — 웜 오프화이트 + 스튜디오 그레이 + 코랄/잉크

## 화면 구성 (탭 3개)

### 1. 탐색 (Explore Feed)
- `data/feed.json` 의 **실제 재생 가능한 영상 21개(KR) · 21개(ZH)** 를 카드 피드로 보여 줍니다 (검증 방법은 아래).
  - KR: YouTube — 챌린지(릴레이댄스·랜덤플레이댄스) 6 · 안무 거울모드 8 · 기초/루틴 7
  - ZH: Bilibili — 翻跳挑战 5 · 镜面扒舞 8 · 基础跟练 8
- 카드: 썸네일(16:9 실사 썸네일) · 카테고리 칩 · 거울모드 배지 · 난이도(입문/중급/고급 · 入门/进阶/高阶) · 길이 · ♥ 즐겨찾기 · 채널 · 연습하기
- **검색 입력** — 로컬 피드(제목·채널·카테고리·난이도) 즉시 필터 + 검색어가 있으면 **외부 검색 링크**가 `YouTube에서 ‘검색어’ 검색` / `B站搜索“검색어”` 로 바뀝니다.
- **카테고리 칩** — 전체 / 챌린지 / 안무 거울모드 / 기초·루틴 (ZH: 全部 / 翻跳挑战 / 镜面扒舞 / 基础跟练)
- 카드를 누르면 **연습 탭으로 바로 이동**하며 그 영상이 로드됩니다.

### 2. 연습 (Practice Studio)
- 소스: 탐색 카드 · **내 영상 업로드**(mp4/mov/webm) · **링크 붙여넣기**(KR: YouTube 주소·11자 ID / ZH: Bilibili 주소·BV 번호, b23.tv 단축 링크는 안내 후 차단)
- 무대: **2분할 (영상 + 내 모습)** — 모바일 상하 / 태블릿·PC 좌우(≥768px) 기본, `좌우/위아래 분할` · `위치 바꾸기` 토글
- 재생: `연습 시작/일시정지`, `처음부터`, **배속 0.5× · 0.75× · 1× · 1.25×**, **거울모드(좌우 반전)**, 진행 바 드래그
- **A–B 구간 반복**: A 지정 → B 지정 → 자동 반복, 진행 바에 A/B 마커와 구간 표시, `해제`
  - YouTube: IFrame API `getCurrentTime/seekTo` 폴링(250ms)으로 동작
  - Bilibili: 플레이어 iframe 내부 조작(재생·배속·반복)만 가능 → 해당 컨트롤 비활성 + 안내 배너
- **카운트다운 3·2·1** 체크박스, 영상 소리 체크박스(로컬 영상), 마이크 수음(임베드 모드 녹화 소리)
- 카메라: `카메라 켜기/끄기`, `카메라 전환`(전면↔후면), `초광각 우선`(최대 광각 렌즈 자동 선택 + 최소 줌), **🎯 자동 트래킹** — Center Stage 방식 크롭 추적
  - `TRACK_ZOOM_ULTRA = 1.85` / `TRACK_ZOOM_WIDE = 1.5`, `TRACK_HOME = (0.5, 0.46)`
  - 저해상도(96px) 프레임 분석: 프레임 간 움직임 + 배경 대비 전경 + 피부색 가중 + EMA/데드존 → `(cx, cy)` 추적, 정지 자세 색 모델 보호(고스팅 제거), 미리보기 위 크롭 프레임 오버레이
- 녹화: `녹화 방식` **내 모습만 / 2분할 같이**, 자동 비율(2분할: 상하 720×1280 · 좌우 1280×720, 내 모습만: 카메라 비율 긴 변 1280)
  - `canvas.captureStream(30)` + `MediaRecorder` (H.264/MP4 우선, WebM 폴백), 오디오는 Web Audio `MediaStreamDestination`(영상 소리 + 마이크)
  - **iOS Safari 호환**: 2분할 패널은 `ctx.filter='blur()'` 대신 클리핑 + 단색 패딩 (taichi `76234c1` 방식)
  - YouTube/Bilibili 모드에서는 보안상 iframe 화면을 캔버스로 담을 수 없어 **내 모습만** 녹화(2분할 버튼 비활성 안내)
- 녹화 완료 → 결과 모달: 미리보기 · **📸 사진첩에 저장**(Web Share API `navigator.share({files})`, 모바일) · **💾 파일로 다운로드** · 다시 녹화

### 3. 보관함 (Saved)
- **즐겨찾기** (`kpop.favs`), **최근 연습 12개** (`kpop.recent`), **내 링크 20개** (`kpop.links`), **최근 녹화 10개**(이번 세션 미리보기·저장·삭제)
- 모두 `localStorage` + 메모리만 사용 — 서버·계정 없음

## data/feed.json 형식

```json
{
  "version": 1,
  "updated": "2026-12-29T17:50:00+08:00",
  "ko": { "videos": [
    { "id": "youtube:p2ls_1m-JTY", "platform": "youtube", "vid": "p2ls_1m-JTY",
      "title": "ILLIT - ‘Magnetic' Dance Practice Mirrored [4K]", "channel": "BLACK CAT",
      "category": "mirror", "difficulty": "easy", "mirror": true,
      "duration": 160, "views": 7570331,
      "thumb": "https://i.ytimg.com/vi/p2ls_1m-JTY/hqdefault.jpg",
      "url": "https://www.youtube.com/watch?v=p2ls_1m-JTY" }
  ]},
  "zh": { "videos": [
    { "id": "bilibili:BV1Cm411k7q8", "platform": "bilibili", "vid": "BV1Cm411k7q8",
      "title": "【4K镜面】ILLIT - Magnetic …", "channel": "小鱼旺仔",
      "category": "mirror", "difficulty": "easy", "mirror": true,
      "duration": 3293, "views": 1727270,
      "thumb": "https://i1.hdslb.com/bfs/archive/c9403339….jpg",
      "url": "https://www.bilibili.com/video/BV1Cm411k7q8/" }
  ]}
}
```
- `category`: `challenge` | `mirror` | `basic` · `difficulty`: `easy` | `medium` | `hard`
- 앱은 현재 언어의 블록에서 자기 플랫폼(KR=youtube, ZH=bilibili)만 표시합니다.
- **영상 검증 방법**: KR은 YouTube oEmbed(200 + title → 공개·임베드 가능) + 썸네일 HEAD, ZH는 Bilibili `x/web-interface/view`(code 0, state 0) + 플레이어 URL — 42개 모두 통과, dead 0.

## 피드 자동 갱신 — `scripts/update_feed.py`

표준 라이브러리만 사용합니다(설치·API 키 없음).

```bash
python3 scripts/update_feed.py             # 확인 + 메타데이터 갱신 + 죽은 영상 제거 후 data/feed.json 저장
python3 scripts/update_feed.py --dry-run   # 결과만 출력
python3 scripts/update_feed.py --keep-dead # 죽은 영상은 dead:true 로 표시만
```
- 하는 일: YouTube oEmbed/썸네일 HEAD, Bilibili view API로 42개 전부 재검증 → 제목·채널·길이·썸네일·조회수 최신화 → 삭제·비공개 영상 제거 → `updated` 갱신. 안전장치: 언어별 살아 있는 영상이 8개 미만이면 저장하지 않음.
- **예약 작업 예시** (매주 월요일 07:00, 상하이 기준):
  ```
  0 7 * * 1 cd <repo>/kpop-dance && python3 scripts/update_feed.py && git add data/feed.json && git commit -m "chore: refresh feed" && git push
  ```
  (Pickle 예약 작업으로 만들 때는 `check.sh`에서 `python3 scripts/update_feed.py --dry-run`의 dead 개수 또는 `updated` 날짜를 검사하고, 바뀐 경우에만 커밋·푸시하도록 구성하면 됩니다. 이 저장소는 아직 예약 작업을 등록하지 않았습니다.)

## 로컬 실행 · 검증

```bash
python3 -m http.server 8790      # work/kpop-dance 에서 실행 → http://127.0.0.1:8790/
python3 scripts/verify_local.py  # Playwright 전체 검증(108개 체크) + downloads/ 스크린샷 4장
python3 scripts/verify_local.py --live https://cc1825.github.io/kpop-dance/ --smoke-only   # 실서비스 스모크
```
- `verify_local.py` 는 임시 로컬 서버를 띄우고 390×844 / 820×1180 / 1280×800 에서 KR·ZH 탐색·연습·보관함을 검사합니다: 썸네일 깨짐 0, 같은 출처 콘솔 오류 0, JS 예외 0, 404 0, 가로 넘침 0, 테마 유지, 카드→연습 이동, YouTube/Bilibili iframe 생성, A–B 반복, 카메라 켜기/트래킹, 링크 붙여넣기, 즐겨찾기, **내 영상 업로드 + 2분할 녹화 → 결과 모달**, PWA(매니페스트·SW `kpop-dance-v1`·아이콘 5종).
- 테스트용 샘플 영상은 ffmpeg(`testsrc2` + `sine`, 6초 MP4)로 임시 폴더에 즉석 생성합니다.
- 결과 JSON: `scripts/verify_results.json` (기본, git 추적 제외)

## 폴더 구조

```
work/kpop-dance/
├─ index.html                 KR (lang=ko, YouTube) — ?lang=zh 리디렉트
├─ zh/index.html              ZH (lang=zh-CN, Bilibili) — ?lang=ko 리디렉트
├─ css/style.css              테마 토큰 2종 + 전체 레이아웃/반응형
├─ js/app.js                  탐색 피드·연습 엔진(taichi 검증 모듈 재사용)·보관함
├─ data/feed.json             KR 21 + ZH 21 검증된 영상
├─ icons/                     icon.svg · icon-32/180/192/512.png
├─ manifest.webmanifest       KR PWA 매니페스트
├─ zh/manifest.webmanifest    ZH PWA 매니페스트
├─ sw.js                      Service Worker (kpop-dance-v1)
├─ scripts/update_feed.py     피드 재검증·갱신 (표준 라이브러리)
├─ scripts/verify_local.py    Playwright 검증 + 스크린샷 + 라이브 스모크
├─ .nojekyll                  GitHub Pages Jekyll 비활성화
└─ README.md
```

## taichi(`cc1825/taichi`)에서 재사용한 검증 모듈
- YouTube IFrame Player + 250ms 폴링(`getCurrentTime/getDuration/seekTo/setPlaybackRate`)과 A–B 구간 반복 로직
- Bilibili `player.bilibili.com/player.html?bvid=…&high_quality=1&danmaku=0` 임베드 & b23.tv/파싱 규칙
- 카메라 최대 광각(초광각 우선) 선택·`tuneLens` 최소 줌, 전면/후면 전환
- Center Stage 크롭 추적 엔진(`TRACK_ZOOM_ULTRA=1.85`, `TRACK_ZOOM_WIDE=1.5`, 색 모델 보호, 크롭 오버레이)
- 2분할 캔버스 녹화(`captureStream` + `MediaRecorder`) — iOS Safari `ctx.filter=blur` 미지원 대응한 클리핑+단색 패딩
- Web Share API `📸 사진첩에 저장`(클릭 핸들러 안 동기 호출) + 다운로드 폴백
(이번 앱에는 taichi의 '편집 스튜디오'·동작 가이드 탭은 넣지 않고, K-POP 탐색 피드·보관함·테마 2종·ZH B站 모드로 범위를 정리했습니다.)

## 한계 · 실기기 확인이 필요한 것
헤드리스 Chromium(데이터센터 IP)에서는 YouTube·Bilibili 임베드 iframe이 각각 "This video is unavailable" / 412 오류 화면을 띄웁니다. 그래서 앱은 임베드 로드 전까지 **실제 썸네일 포스터(재생 버튼)** 를 덮어 두고, YouTube `onError` 시 포스터 안내를 "YouTube에서 열기"로 바꿔 탭하면 새 창으로 엽니다. 아래 항목은 **실제 아이폰 Safari**에서 확인이 필요합니다:
1. 전면/후면 카메라 권한·전환, 초광각(0.5×) 렌즈 자동 선택 (`getCapabilities().zoom`)
2. Center Stage 크롭 추적의 실제 움직임 추종감과 2분할 녹화 결과물(AVC MP4 코덱, 방향)
3. `📸 사진첩에 저장`(Web Share 파일 공유 → '비디오 저장') 동작
4. YouTube 임베드 오디오 · 자동재생 정책, Bilibili iframe 재생 (실사용 중국 네트워크)
5. iOS PWA 홈 화면 추가(manifest·apple-touch-icon 180)

## 배포
- `main` = 소스, `gh-pages` = 같은 정적 사이트(GitHub Pages `gh-pages` 브랜치 root).
- Pages: https://cc1825.github.io/kpop-dance/ (KR) · https://cc1825.github.io/kpop-dance/zh/ (ZH)
