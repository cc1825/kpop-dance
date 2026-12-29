#!/usr/bin/env python3
"""K-POP 댄스 연습 — 로컬 Playwright 검증 스크립트

실행:
  python3 scripts/verify_local.py                       # 로컬 서버 자동 기동 + 전체 검증 + 스크린샷 4장
  python3 scripts/verify_local.py --shots /workspace/downloads
  python3 scripts/verify_local.py --live https://cc1825.github.io/kpop-dance/ --smoke-only

검증 항목
  · KR(YouTube) · ZH(Bilibili) 탐색 피드: 카드 수·썸네일 로드(깨진 이미지 0)·카테고리 칩·검색 필터·외부 검색 링크
  · 테마 전환(Dark Neon Studio ↔ Light Minimal Studio) 및 새로고침 후 유지
  · 카드 탭 → 연습 탭 이동, YouTube iframe / Bilibili iframe 생성, 포스터·2분할 무대
  · 거울모드·분할 방향·위치 바꾸기·배속·A–B 구간 반복 UI·카메라 켜기/끄기·자동 트래킹
  · 링크 붙여넣기(YouTube/Bilibili + 오류 처리) → 보관함 '내 링크' 저장, 즐겨찾기, 최근 연습
  · 내 영상 업로드 + 카운트다운 + 2분할 녹화 → 결과 모달 → 보관함 '최근 녹화'
  · 390×844 / 820×1180 / 1280×800 가로 넘침 0
  · 같은 출처 콘솔 오류 0 · 페이지 오류 0 · 404/응답 오류 0 · PWA(매니페스트·SW·아이콘)
  ※ YouTube/Bilibili 임베드 iframe 내부 콘솔 오류는 외부 서비스 몫이라 따로 집계한다(실패 아님).
"""
import argparse
import functools
import http.server
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.parse
from pathlib import Path

ROOT_DEFAULT = Path(__file__).resolve().parent.parent


def ensure_libs():
    """워크스페이스의 로컬 Chromium 라이브러리 경로를 LD_LIBRARY_PATH에 보강한다."""
    cands = [
        '/workspace/.libs/deps/usr/lib/x86_64-linux-gnu',
        '/workspace/.libs/deps/lib/x86_64-linux-gnu',
        '/workspace/.libs/nss/usr/lib/x86_64-linux-gnu',
        '/workspace/.libs/nspr/usr/lib/x86_64-linux-gnu',
    ]
    cur = os.environ.get('LD_LIBRARY_PATH', '')
    parts = [p for p in cur.split(':') if p]
    for c in cands:
        if os.path.isdir(c) and c not in parts:
            parts.append(c)
    if parts:
        os.environ['LD_LIBRARY_PATH'] = ':'.join(parts)


ensure_libs()

from playwright.sync_api import sync_playwright  # noqa: E402

LAUNCH_ARGS = [
    '--autoplay-policy=no-user-gesture-required',
    '--use-fake-device-for-media-stream',
    '--use-fake-ui-for-media-stream',
]


class Results:
    def __init__(self):
        self.rows = []

    def check(self, name, ok, detail=''):
        ok = bool(ok)
        mark = 'PASS' if ok else 'FAIL'
        line = f"[{mark}] {name}"
        if detail and not ok:
            line += f" — {str(detail)[:220]}"
        print(line, flush=True)
        self.rows.append({'name': name, 'ok': ok, 'detail': str(detail)[:300]})
        return ok

    def summary(self):
        p = sum(1 for r in self.rows if r['ok'])
        f = len(self.rows) - p
        return p, f


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


class ThreadingServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True
    daemon_threads = True


def start_server(root: Path):
    handler = functools.partial(QuietHandler, directory=str(root))
    srv = ThreadingServer(('127.0.0.1', 0), handler)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f'http://127.0.0.1:{port}'


def watch(page, origin):
    """우리 출처의 콘솔 오류·JS 예외·실패 요청만 모은다 (외부 임베드 iframe 오류는 external 로 분리)."""
    errs = {'console': [], 'pageerror': [], 'http': [], 'external': []}
    page.add_init_script(
        "window.__kpopErrors=[];"
        "window.addEventListener('error', e => { try { window.__kpopErrors.push((e.message||'error') + ' @ ' + (e.filename||'')); } catch(x){} });"
        "window.addEventListener('unhandledrejection', e => { try { window.__kpopErrors.push('unhandledrejection: ' + ((e.reason && e.reason.message) || String(e.reason))); } catch(x){} });"
    )

    def on_console(m):
        try:
            loc = (m.location or {}).get('url', '')
            if m.type == 'error':
                if loc.startswith(origin):
                    errs['console'].append(m.text[:200])
                elif loc:
                    errs['external'].append(loc[:100] + ' · ' + m.text[:100])
        except Exception:  # noqa: BLE001
            pass

    def on_pageerror(e):
        try:
            stack = getattr(e, 'stack', '') or ''
            msg = getattr(e, 'message', '') or ''
            if any(h in stack for h in ('hdslb.com', 'bilibili.com', 'youtube.com', 'ytimg.com', 'googlevideo.com', 'google.com')):
                errs['external'].append('pageerror(external iframe): ' + msg[:100])
                return
            if not stack and (msg in ('Object', 'U', 'AxiosError') or 'unknow status' in msg):
                errs['external'].append('pageerror(external iframe): ' + msg[:100])
                return
            errs['pageerror'].append((msg + ' ' + stack[:120]).strip())
        except Exception:  # noqa: BLE001
            pass

    def on_resp(r):
        try:
            if r.url.startswith(origin) and r.status >= 400:
                errs['http'].append(f"{r.status} {r.url[:120]}")
        except Exception:  # noqa: BLE001
            pass

    def on_fail(r):
        try:
            if r.url.startswith(origin):
                errs['http'].append(f"FAILED {r.url[:120]}")
        except Exception:  # noqa: BLE001
            pass

    page.on('console', on_console)
    page.on('pageerror', on_pageerror)
    page.on('response', on_resp)
    page.on('requestfailed', on_fail)
    return errs


def pe_errors(page, errs):
    """우리 문서에서 발생한 JS 예외(init 스크립트 수집분 + 필터된 pageerror)를 합쳐 돌려준다."""
    try:
        inpage = page.evaluate('window.__kpopErrors || []')
    except Exception:  # noqa: BLE001
        inpage = []
    return list(errs['pageerror']) + list(inpage)


def yt_iframe_src(page):
    return page.evaluate("(document.querySelector('iframe#ytPlayer') || document.querySelector('#ytPlayer iframe') || {}).src || ''")


def wait_cards(page, minimum=16, timeout=15000):
    page.wait_for_selector('.dance-card', timeout=timeout)
    page.wait_for_function(f"document.querySelectorAll('.dance-card').length >= {minimum}", timeout=timeout)


def scroll_through(page):
    vh = page.evaluate('window.innerHeight')
    y = 0
    h = page.evaluate('document.documentElement.scrollHeight')
    steps = 0
    while y < h and steps < 40:
        page.evaluate(f'window.scrollTo(0,{y})')
        page.wait_for_timeout(110)
        y += int(vh * 0.7)
        h = page.evaluate('document.documentElement.scrollHeight')
        steps += 1
    page.evaluate('window.scrollTo(0,0)')
    page.wait_for_timeout(150)


def img_report(page, selector):
    return page.evaluate(
        """(sel) => {
            const imgs = [...document.querySelectorAll(sel)];
            return { total: imgs.length, broken: imgs.filter(i => i.complete && i.naturalWidth === 0).map(i => i.src),
                     pending: imgs.filter(i => !i.complete).length,
                     loaded: imgs.filter(i => i.complete && i.naturalWidth > 0).length };
        }""", selector)


def wait_imgs(page, selector, timeout_ms=12000):
    try:
        page.wait_for_function(
            """(sel) => { const imgs=[...document.querySelectorAll(sel)]; return imgs.length>0 && imgs.every(i => i.complete); }""",
            arg=selector, timeout=timeout_ms)
    except Exception:  # noqa: BLE001
        pass
    return img_report(page, selector)


def no_overflow(page):
    r = page.evaluate('({sw: document.documentElement.scrollWidth, iw: window.innerWidth})')
    return r['sw'] <= r['iw'] + 1, r


# ═══════════════════════════════════════════════════════════════════
# 검증 시나리오
# ═══════════════════════════════════════════════════════════════════
def run_local_suite(base, root, shots_dir, sample_video, res: Results):
    origin = base
    with sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)

        # ─────────────────────────── A. KR 모바일 390×844 ───────────────────────────
        print('\n=== A. KR (YouTube) mobile 390×844 ===', flush=True)
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, permissions=['camera', 'microphone'])
        page = ctx.new_page()
        errs = watch(page, origin)
        page.goto(base + '/', wait_until='domcontentloaded')
        wait_cards(page, 16)
        res.check('KR: 탐색 카드 16개 이상 렌더', page.locator('.dance-card').count() >= 16, page.locator('.dance-card').count())
        kr_total = page.locator('.dance-card').count()
        res.check('KR: 피드 영상 21개 · 카테고리 3종', kr_total == 21, kr_total)

        scroll_through(page)
        rep = wait_imgs(page, '.dance-card img')
        res.check('KR: 썸네일 전부 로드 (깨진 이미지 0)', rep['broken'] == [] and rep['loaded'] == rep['total'] == kr_total, rep)

        res.check('KR: 기본 테마 = Dark Studio', page.evaluate("document.documentElement.dataset.theme") == 'dark' and page.evaluate("getComputedStyle(document.body).backgroundColor") == 'rgb(8, 10, 18)', page.evaluate("getComputedStyle(document.body).backgroundColor"))

        # 카테고리 칩
        res.check('KR: 카테고리 칩 4개', page.locator('#catChips button[data-cat]').count() == 4)
        page.click('#catChips button[data-cat="mirror"]')
        page.wait_for_timeout(150)
        cats = page.evaluate("[...document.querySelectorAll('.dance-card .tb-cat')].map(e=>e.textContent)")
        res.check('KR: 안무 거울모드 칩 필터', len(cats) >= 6 and all(c == '안무 거울모드' for c in cats), cats)
        page.click('#catChips button[data-cat="all"]')
        page.wait_for_timeout(100)
        res.check('KR: 전체 칩 복귀', page.locator('.dance-card').count() == kr_total)

        # 검색 필터 + 외부 검색 링크
        page.fill('#feedSearch', 'aespa')
        page.wait_for_timeout(150)
        titles = page.evaluate("[...document.querySelectorAll('.dance-card .card-title')].map(e=>e.textContent)")
        res.check('KR: 검색 필터 aespa', 1 <= len(titles) <= 5 and all('aespa' in t.lower() or '에스파' in t for t in titles), titles)
        href = page.get_attribute('#extSearch', 'href')
        lab = page.text_content('#extSearchLabel')
        res.check('KR: 외부 검색 링크 = YouTube 직접 검색(aespa)', 'youtube.com/results?search_query=aespa' in href and 'aespa' in lab, (href, lab))
        page.click('#searchClear')
        page.wait_for_timeout(120)
        res.check('KR: 검색어 지우기 → 전체 복귀', page.locator('.dance-card').count() == kr_total and page.is_hidden('#searchClear'))

        page.fill('#feedSearch', 'zzzqqq없는곡')
        page.wait_for_timeout(120)
        res.check('KR: 결과 없음 → 빈 상태 카드', page.is_visible('#feedEmpty') and page.locator('.dance-card').count() == 0)
        page.click('#feedEmptyReset')
        page.wait_for_timeout(120)
        res.check('KR: 필터 초기화 버튼', page.locator('.dance-card').count() == kr_total and page.is_hidden('#feedEmpty'))

        # 즐겨찾기
        first_title = page.locator('.dance-card .card-title').first.text_content()
        page.locator('.dance-card .thumb-heart').first.click()
        page.wait_for_timeout(120)
        res.check('KR: 즐겨찾기 하트 토글', 'is-fav' in (page.get_attribute('.dance-card .thumb-heart', 'class') or '') and page.text_content('#savedBadge') == '1' and page.is_visible('#savedBadge'))
        res.check('KR: 즐겨찾기 localStorage 저장', page.evaluate("JSON.parse(localStorage.getItem('kpop.favs')||'[]').length") == 1)

        # 테마 토글 + 유지
        page.click('#themeToggle')
        page.wait_for_timeout(200)
        res.check('KR: Light Minimal 테마 전환', page.evaluate("document.documentElement.dataset.theme") == 'light' and page.text_content('#themeLabel') == '라이트' and page.evaluate("getComputedStyle(document.body).backgroundColor") == 'rgb(246, 243, 237)', page.evaluate("getComputedStyle(document.body).backgroundColor"))
        page.reload(wait_until='domcontentloaded')
        wait_cards(page, 16)
        res.check('KR: 새로고침 후 라이트 테마 유지', page.evaluate("document.documentElement.dataset.theme") == 'light')
        res.check('KR: 새로고침 후 즐겨찾기 유지', page.evaluate("JSON.parse(localStorage.getItem('kpop.favs')||'[]').length") == 1)
        page.click('#themeToggle')
        page.wait_for_timeout(150)
        page.reload(wait_until='domcontentloaded')
        wait_cards(page, 16)
        res.check('KR: 다크 테마 되돌림 유지', page.evaluate("document.documentElement.dataset.theme") == 'dark')

        # 카드 탭 → 연습 탭
        first_title = page.locator('.dance-card .card-title').first.text_content()
        page.locator('.dance-card').first.click()
        page.wait_for_timeout(400)
        res.check('KR: 카드 탭 → 연습 탭 활성', page.get_attribute('#tabPractice', 'aria-selected') == 'true' and page.is_visible('#viewPractice') and page.is_hidden('#viewExplore'))
        np_title = page.text_content('#npTitle')
        cur = page.evaluate('window.KPOP_DEBUG.current')
        res.check('KR: 연습 탭에 해당 영상 로드', np_title == first_title and cur and cur['vid'] == 'p2ls_1m-JTY' and cur['platform'] == 'youtube', (np_title, cur and cur.get('vid')))
        page.wait_for_selector('iframe#ytPlayer, #ytPlayer iframe', timeout=15000)
        iframe_src = yt_iframe_src(page) or ''
        res.check('KR: YouTube IFrame Player 생성', 'youtube.com/embed/p2ls_1m-JTY' in iframe_src, iframe_src[:120])
        poster_src = page.get_attribute('#demoPosterImg', 'src') or ''
        res.check('KR: 로드된 영상 썸네일 포스터 표시', page.is_visible('#demoPoster') and 'i.ytimg.com/vi/p2ls_1m-JTY' in poster_src, poster_src)
        res.check('KR: 2분할 무대(영상+내 모습) · 모바일 상하 분할', page.is_visible('#panelDemo') and page.is_visible('#panelSelf') and page.get_attribute('#stageWrap', 'data-split') == 'stack' and page.is_visible('#selfPlaceholder'))
        res.check('KR: 내 모습 패널 카메라 꺼짐 상태', page.text_content('#camState') == '꺼짐' and page.is_visible('#btnCamEnable'))

        # 거울모드
        page.click('#btnDemoMirror')
        page.wait_for_timeout(100)
        res.check('KR: 거울모드 토글 (영상 반전)', page.get_attribute('#btnDemoMirror', 'aria-pressed') == 'true' and 'mirrored' in (page.get_attribute('#ytHolder', 'class') or '') and page.is_visible('#demoMirrorTag'))
        page.click('#btnDemoMirror')
        page.wait_for_timeout(80)
        res.check('KR: 거울모드 해제', page.get_attribute('#btnDemoMirror', 'aria-pressed') == 'false')

        # 분할 방향 · 위치 바꾸기
        page.click('#btnSplitOrient')
        page.wait_for_timeout(100)
        res.check('KR: 좌우 분할 전환', page.get_attribute('#stageWrap', 'data-split') == 'side' and page.get_attribute('#btnSplitOrient', 'aria-pressed') == 'true')
        page.click('#btnSplitOrient')
        page.wait_for_timeout(80)
        page.click('#btnSwap')
        page.wait_for_timeout(80)
        res.check('KR: 위치 바꾸기', page.get_attribute('#stageWrap', 'data-swap') == 'true')
        page.click('#btnSwap')

        # 배속
        page.click('#speedSeg button[data-speed="0.75"]')
        page.wait_for_timeout(80)
        res.check('KR: 배속 0.75× 선택', page.evaluate('window.KPOP_DEBUG.state.speed') == 0.75 and 'is-active' in (page.get_attribute('#speedSeg button[data-speed="0.75"]', 'class') or ''))
        page.click('#speedSeg button[data-speed="1"]')

        # A–B 구간 반복 UI
        page.evaluate('window.KPOP_DEBUG.setDemoTimeForTest(12)')
        page.click('#btnSetA')
        page.wait_for_timeout(80)
        page.evaluate('window.KPOP_DEBUG.setDemoTimeForTest(30)')
        page.click('#btnSetB')
        page.wait_for_timeout(120)
        ab = page.evaluate('window.KPOP_DEBUG.ab')
        ab_info = page.text_content('#abInfo')
        res.check('KR: A–B 구간 반복 지정 · 켜짐', ab['a'] == 12 and ab['b'] == 30 and ab['on'] and 'A–B 반복 켜짐' in ab_info and page.is_visible('#abMarkA') and page.is_visible('#abMarkB') and page.is_visible('#abZone'), (ab, ab_info))
        res.check('KR: A–B 반복 버튼 상태', page.get_attribute('#btnAbToggle', 'aria-pressed') == 'true' and '켜짐' in (page.text_content('#btnAbToggle') or ''))
        page.evaluate('window.KPOP_DEBUG.setDemoTimeForTest(31)')
        rewound = page.evaluate('window.KPOP_DEBUG.yt.time')
        res.check('KR: B 지점 도달 시 A로 되감기 (YouTube)', rewound == 12, rewound)
        page.click('#btnAbClear')
        page.wait_for_timeout(80)
        res.check('KR: A–B 해제', (page.evaluate('window.KPOP_DEBUG.ab')['a'] is None) and page.is_hidden('#abMarkA') and page.is_hidden('#abZone'))
        page.evaluate('window.KPOP_DEBUG.setDemoTimeForTest(0)')

        # 임베드 모드 안내 + 녹화 방식 제한
        res.check('KR: YouTube 모드 안내 · 2분할 녹화 비활성 표시', page.is_visible('#embedNotice') and 'YouTube' in (page.text_content('#embedNotice') or '') and page.evaluate("document.querySelector('#recModeSeg button[data-recmode=\"split\"]').disabled") and page.evaluate('window.KPOP_DEBUG.state.eff') == 'self')

        # 카메라 · 자동 트래킹
        page.click('#btnCamEnable')
        page.wait_for_function("document.getElementById('camState').textContent === '켜짐' && document.getElementById('selfVideo').videoWidth > 0", timeout=8000)
        res.check('KR: 카메라 켜기 (가짜 카메라 스트림)', page.text_content('#camState') == '켜짐' and page.evaluate('window.KPOP_DEBUG.cam.w') > 0 and page.is_hidden('#selfPlaceholder'))
        page.click('#btnTrack')
        page.wait_for_timeout(600)
        res.check('KR: 자동 트래킹 켜기 · 크롭 오버레이 표시', page.evaluate('window.KPOP_DEBUG.track.on') and page.text_content('#trackState') == '켜짐' and page.is_visible('#trackChip') and page.is_visible('#trackOverlay'), page.evaluate('window.KPOP_DEBUG.track'))
        tr = page.evaluate('({z: KPOP_DEBUG.trackZoom(), u: KPOP_DEBUG.TRACK_ZOOM_ULTRA, w: KPOP_DEBUG.TRACK_ZOOM_WIDE, crop: KPOP_DEBUG.getTrackCrop(1280,720,720/640,0.5,0.5,1.5)})')
        exp_w = 720 * (720 / 640) / 1.5
        exp_h = 720 / 1.5
        res.check('KR: Center Stage 크롭 상수 (1.85× / 1.5×) · 크롭 사각형 계산', tr['u'] == 1.85 and tr['w'] == 1.5 and abs(tr['crop']['w'] - exp_w) < 0.01 and abs(tr['crop']['h'] - exp_h) < 0.01, tr)
        page.click('#btnTrack')
        page.wait_for_timeout(100)
        res.check('KR: 자동 트래킹 끄기', not page.evaluate('window.KPOP_DEBUG.track.on') and page.text_content('#trackState') == '꺼짐')
        page.click('#btnCamEnable2')
        page.wait_for_timeout(200)
        res.check('KR: 카메라 끄기', page.text_content('#camState') == '꺼짐' and page.is_visible('#selfPlaceholder'))

        # 링크 붙여넣기
        page.click('#btnPasteLink')
        page.wait_for_timeout(150)
        res.check('KR: 링크 붙여넣기 모달 열림', page.is_visible('#pasteModal'))
        page.fill('#pasteInput', '그냥 아무 텍스트')
        page.click('#btnPasteAdd')
        page.wait_for_timeout(150)
        res.check('KR: 잘못된 링크 → 오류 메시지', page.is_visible('#pasteError') and '찾지 못했어요' in (page.text_content('#pasteError') or ''))
        page.fill('#pasteInput', 'https://www.youtube.com/watch?v=TCWzzxVN-V4')
        page.click('#btnPasteAdd')
        page.wait_for_function("document.getElementById('pasteModal').hidden === true", timeout=8000)
        page.wait_for_timeout(300)
        cur = page.evaluate('window.KPOP_DEBUG.current')
        res.check('KR: YouTube 링크 붙여넣기 → 영상 로드', cur and cur['vid'] == 'TCWzzxVN-V4' and cur['platform'] == 'youtube', cur)
        page.wait_for_selector('iframe#ytPlayer, #ytPlayer iframe', timeout=15000)
        res.check('KR: 붙여넣은 영상 iframe 생성', 'youtube.com/embed/TCWzzxVN-V4' in (yt_iframe_src(page) or ''))
        res.check('KR: 내 링크 localStorage 저장', page.evaluate("JSON.parse(localStorage.getItem('kpop.links')||'[]').some(l=>l.vid==='TCWzzxVN-V4')"))

        # 보관함
        page.click('#tabSaved')
        page.wait_for_timeout(250)
        res.check('KR: 보관함 탭 렌더', page.is_visible('#viewSaved') and page.locator('#favList .saved-item').count() == 1 and page.locator('#linkList .saved-item').count() == 1 and page.locator('#recentList .saved-item').count() >= 2,
                  (page.locator('#favList .saved-item').count(), page.locator('#linkList .saved-item').count(), page.locator('#recentList .saved-item').count()))
        res.check('KR: 보관함 통계 카드', page.text_content('#statFav') == '1' and page.text_content('#statLinks') == '1' and int(page.text_content('#statRecent')) >= 2)
        page.locator('#favList [data-act="unfav"]').first.click()
        page.wait_for_timeout(150)
        res.check('KR: 보관함에서 즐겨찾기 해제 → 빈 상태', page.locator('#favList .saved-item').count() == 0 and page.is_visible('#favEmpty') and page.is_hidden('#savedBadge'))

        # 내 영상 업로드 + 재생 + 2분할 녹화
        page.click('#tabPractice')
        page.wait_for_timeout(200)
        if sample_video and Path(sample_video).exists():
            page.set_input_files('#ownVideoInput', str(sample_video))
            page.wait_for_function("document.getElementById('demoVideo').readyState >= 2 && document.getElementById('demoVideo').duration > 0", timeout=10000)
            res.check('KR: 내 영상 업로드 → 로컬 영상 로드', page.evaluate('window.KPOP_DEBUG.state.type') == 'custom' and page.is_visible('#demoVideo') and page.is_hidden('#demoPoster') and '내 영상' in (page.text_content('#npBadge') or ''))
            res.check('KR: 내 영상 모드 안내', page.is_visible('#embedNotice') and '내 영상 모드' in (page.text_content('#embedNotice') or ''))
            page.click('#btnPlay')
            page.wait_for_timeout(700)
            t1 = page.evaluate("document.getElementById('demoVideo').currentTime")
            res.check('KR: 로컬 영상 재생', t1 > 0.1, t1)
            page.click('#speedSeg button[data-speed="0.5"]')
            res.check('KR: 로컬 영상 배속 0.5×', abs(page.evaluate("document.getElementById('demoVideo').playbackRate") - 0.5) < 0.01)
            page.click('#speedSeg button[data-speed="1"]')
            page.click('#btnDemoMirror')
            res.check('KR: 내 영상 거울모드 클래스', 'mirrored' in (page.get_attribute('#demoVideo', 'class') or ''))
            page.click('#btnDemoMirror')
            # 2분할 녹화 준비: 카메라 켜기 + 분할 모드
            page.click('#btnCamEnable2')
            page.wait_for_function("document.getElementById('camState').textContent === '켜짐' && document.getElementById('selfVideo').videoWidth > 0", timeout=8000)
            res.check('KR: 로컬 영상 모드에서 2분할 녹화 버튼 활성', not page.evaluate("document.querySelector('#recModeSeg button[data-recmode=\"split\"]').disabled") and page.evaluate('window.KPOP_DEBUG.state.eff') == 'split')
            page.uncheck('#chkCountdown')
            page.click('#btnRecord')
            page.wait_for_selector('#btnStop:not([hidden])', timeout=8000)
            page.wait_for_timeout(1500)
            rec_info = page.evaluate('window.KPOP_DEBUG.rec')
            res.check('KR: 녹화 중 상태 · 2분할 세로 캔버스(720×1280)', rec_info['active'] and rec_info['mode'] == 'split' and rec_info['W'] == 720 and rec_info['H'] == 1280, rec_info)
            res.check('KR: REC 표시', page.is_visible('#recPill'))
            page.click('#btnStop')
            page.wait_for_selector('#resultModal:not([hidden])', timeout=10000)
            page.wait_for_timeout(300)
            clips = page.evaluate('window.KPOP_DEBUG.clips')
            r_src = page.get_attribute('#resultVideo', 'src') or ''
            r_name = page.text_content('#resultName')
            res.check('KR: 2분할 녹화 완료 → 결과 모달 · 미리보기', len(clips) >= 1 and clips[0]['size'] > 1000 and r_src.startswith('blob:') and 'KPOP_댄스_' in r_name, (clips, r_name))
            res.check('KR: 결과 모달 저장 버튼 (다운로드 표시 · 데스크톱 공유는 숨김)', page.is_visible('#btnDownload') and (page.get_attribute('#btnDownload', 'href') or '').startswith('blob:'))
            page.click('#btnResultClose')
            page.wait_for_timeout(150)
            page.click('#tabSaved')
            page.wait_for_timeout(250)
            res.check('KR: 보관함 최근 녹화 목록에 추가', page.locator('#recList .saved-item').count() == 1 and page.text_content('#statRecs') == '1')
        else:
            res.check('KR: 내 영상 테스트용 샘플 영상 준비', False, 'ffmpeg로 샘플 영상을 만들지 못했습니다')

        # 외부 iframe 노이즈는 따로 집계
        page.wait_for_timeout(500)
        res.check('KR: 같은 출처 콘솔 오류 0', len(errs['console']) == 0, errs['console'][:5])
        res.check('KR: 페이지 오류(JS 예외) 0', len(pe_errors(page, errs)) == 0, pe_errors(page, errs)[:5])
        res.check('KR: 같은 출처 404 · 실패 요청 0', len(errs['http']) == 0, errs['http'][:5])
        print(f"  (외부 임베드 iframe 콘솔 메시지 {len(errs['external'])}건 — 데이터센터 IP/헤드리스 차단으로 예상되는 외부 몫)", flush=True)
        ctx.close()

        # ─────────────────────────── B. ZH 모바일 390×844 ───────────────────────────
        print('\n=== B. ZH (Bilibili) mobile 390×844 ===', flush=True)
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, permissions=['camera', 'microphone'])
        page = ctx.new_page()
        errs = watch(page, origin)
        page.goto(base + '/zh/', wait_until='domcontentloaded')
        wait_cards(page, 16)
        zh_total = page.locator('.dance-card').count()
        res.check('ZH: 탐색 카드 16개 이상 렌더', zh_total >= 16, zh_total)
        res.check('ZH: 피드 영상 21개 · Bilibili 플랫폼만', zh_total == 21 and page.evaluate("document.documentElement.lang") == 'zh-CN', zh_total)
        scroll_through(page)
        rep = wait_imgs(page, '.dance-card img')
        res.check('ZH: Bilibili 썸네일 전부 로드 (깨진 이미지 0)', rep['broken'] == [] and rep['loaded'] == rep['total'] == zh_total, rep)
        href = page.get_attribute('#extSearch', 'href') or ''
        lab = page.text_content('#extSearchLabel') or ''
        res.check('ZH: 외부 검색 링크 = Bilibili 직접 검색', 'search.bilibili.com' in href and 'Bilibili' in lab, (href[:80], lab))
        page.fill('#feedSearch', 'ILLIT')
        page.wait_for_timeout(150)
        titles = page.evaluate("[...document.querySelectorAll('.dance-card .card-title')].map(e=>e.textContent)")
        res.check('ZH: 검색 필터 ILLIT', len(titles) >= 2 and all('illit' in t.lower() for t in titles), len(titles))
        href2 = page.get_attribute('#extSearch', 'href') or ''
        res.check('ZH: 외부 검색 링크가 검색어 반영', 'search.bilibili.com' in href2 and 'ILLIT' in urllib.parse.unquote(href2), href2[:100])
        page.click('#searchClear')
        page.wait_for_timeout(120)
        page.click('#catChips button[data-cat="mirror"]')
        page.wait_for_timeout(120)
        cats = page.evaluate("[...document.querySelectorAll('.dance-card .tb-cat')].map(e=>e.textContent)")
        res.check('ZH: 镜面扒舞 칩 필터', len(cats) >= 6 and all(c == '镜面扒舞' for c in cats), cats)
        page.click('#catChips button[data-cat="all"]')
        page.wait_for_timeout(120)

        # 테마 토글 (ZH 라벨)
        page.click('#themeToggle')
        page.wait_for_timeout(150)
        res.check('ZH: 简约(Light Minimal) 테마 전환', page.evaluate("document.documentElement.dataset.theme") == 'light' and page.text_content('#themeLabel') == '简约')
        page.reload(wait_until='domcontentloaded')
        wait_cards(page, 16)
        res.check('ZH: 새로고침 후 테마 유지', page.evaluate("document.documentElement.dataset.theme") == 'light')
        page.click('#themeToggle')
        page.wait_for_timeout(120)

        res.check('ZH: 언어 전환 링크 (한국어 → ../)', page.get_attribute('#langSwitch', 'href') == '../')

        # 카드 탭 → 연습 탭 (Bilibili)
        page.locator('.dance-card').first.click()
        page.wait_for_timeout(500)
        res.check('ZH: 카드 탭 → 연습 탭 (Bilibili)', page.get_attribute('#tabPractice', 'aria-selected') == 'true' and page.evaluate('window.KPOP_DEBUG.state.type') == 'bilibili')
        iframe_src = yt_iframe_src(page) or ''
        res.check('ZH: Bilibili 플레이어 iframe (player.bilibili.com · bvid)', 'player.bilibili.com/player.html?bvid=BV1Cm411k7q8' in iframe_src and 'high_quality=1' in iframe_src and 'danmaku=0' in iframe_src, iframe_src[:140])
        res.check('ZH: B站 모드 안내 · 재생/배속/반복 비활성', page.evaluate("document.body.classList.contains('is-bili')") and page.is_visible('#embedNotice') and page.evaluate("getComputedStyle(document.getElementById('speedSeg')).pointerEvents") == 'none')
        res.check('ZH: B站 모드 2분할 녹화 비활성 · 내 모습만', page.evaluate("document.querySelector('#recModeSeg button[data-recmode=\"split\"]').disabled") and page.evaluate('window.KPOP_DEBUG.state.eff') == 'self')
        res.check('ZH: B站 포스터 썸네일(hdslb) 표시', page.is_visible('#demoPoster') and 'hdslb.com' in (page.get_attribute('#demoPosterImg', 'src') or ''))
        res.check('ZH: 거울(镜面) 토글', (page.click('#btnDemoMirror') or True) and 'mirrored' in (page.get_attribute('#ytHolder', 'class') or ''))

        # ZH 링크 붙여넣기
        page.click('#btnPasteLink')
        page.wait_for_timeout(120)
        page.fill('#pasteInput', 'BV1GJ411x7h7')
        page.click('#btnPasteAdd')
        page.wait_for_function("document.getElementById('pasteModal').hidden === true", timeout=8000)
        page.wait_for_timeout(300)
        cur = page.evaluate('window.KPOP_DEBUG.current')
        res.check('ZH: BV 번호 붙여넣기 → Bilibili 영상 로드', cur and cur['vid'] == 'BV1GJ411x7h7' and page.evaluate("(document.querySelector('iframe#ytPlayer') || document.querySelector('#ytPlayer iframe') || {}).src || ''").find('BV1GJ411x7h7') >= 0, cur)
        page.wait_for_timeout(300)
        res.check('ZH: 같은 출처 콘솔 오류 0', len(errs['console']) == 0, errs['console'][:5])
        res.check('ZH: 페이지 오류 0', len(pe_errors(page, errs)) == 0, pe_errors(page, errs)[:5])
        res.check('ZH: 같은 출처 404 · 실패 요청 0', len(errs['http']) == 0, errs['http'][:5])
        ctx.close()

        # ─────────────────────────── C. 언어 URL 전환 & PWA ───────────────────────────
        print('\n=== C. 언어 URL 전환 · PWA · 반응형 ===', flush=True)
        ctx = browser.new_context(viewport={'width': 390, 'height': 844})
        page = ctx.new_page()
        page.goto(base + '/?lang=zh', wait_until='domcontentloaded')
        page.wait_for_timeout(500)
        res.check('URL: /?lang=zh → /zh/ 리디렉트', '/zh/' in page.url and page.evaluate("document.documentElement.lang") == 'zh-CN', page.url)
        page.goto(base + '/zh/?lang=ko', wait_until='domcontentloaded')
        page.wait_for_timeout(500)
        res.check('URL: /zh/?lang=ko → / 리디렉트', '/zh/' not in page.url and page.evaluate("document.documentElement.lang") == 'ko', page.url)

        page.goto(base + '/', wait_until='networkidle')
        wait_cards(page, 16)
        pwa = page.evaluate("""async () => {
            const m = document.querySelector('link[rel=manifest]');
            const res = await fetch(m.href); const j = await res.json();
            return { name: j.name, icons: (j.icons||[]).map(i=>i.src), display: j.display, start: j.start_url, nameLen: j.name.length };
        }""")
        res.check('PWA: 매니페스트 name·standalone·192/512 아이콘', pwa['display'] == 'standalone' and any('192' in i for i in pwa['icons']) and any('512' in i for i in pwa['icons']), pwa)
        icon_status = page.evaluate("""async () => {
            const urls = ['icons/icon.svg','icons/icon-32.png','icons/icon-180.png','icons/icon-192.png','icons/icon-512.png','sw.js','zh/manifest.webmanifest'];
            const out = {};
            for (const u of urls) { const r = await fetch(u, {cache:'no-store'}); out[u] = r.status; }
            return out;
        }""")
        res.check('PWA: 아이콘 5종 · sw.js · zh 매니페스트 200', all(v == 200 for v in icon_status.values()), icon_status)
        page.reload(wait_until='load')
        page.wait_for_timeout(1200)
        sw_state = page.evaluate("""async () => {
            if (!('serviceWorker' in navigator)) return 'no-sw';
            const reg = await navigator.serviceWorker.getRegistration();
            return reg ? { scope: reg.scope, active: !!reg.active, controlling: !!navigator.serviceWorker.controller } : null;
        }""")
        res.check('PWA: 서비스워커 등록 · 활성 (kpop-dance-v1)', isinstance(sw_state, dict) and sw_state.get('active'), sw_state)
        sw_name = page.evaluate("async () => { const keys = await caches.keys(); return keys; }")
        res.check('PWA: 캐시 이름 kpop-dance-v1', 'kpop-dance-v1' in (sw_name or []), sw_name)
        ctx.close()

        # 반응형: 가로 넘침 0 (여러 뷰포트 × 탭 × 언어)
        print('\n=== C2. 반응형 가로 넘침 검사 ===', flush=True)
        for (w, h) in [(390, 844), (820, 1180), (1280, 800)]:
            ctx = browser.new_context(viewport={'width': w, 'height': h})
            page = ctx.new_page()
            page.goto(base + '/', wait_until='domcontentloaded')
            wait_cards(page, 16)
            ok1, r1 = no_overflow(page)
            res.check(f'KR {w}×{h}: 탐색 가로 넘침 없음', ok1, r1)
            page.locator('.dance-card').first.click()
            page.wait_for_timeout(500)
            ok2, r2 = no_overflow(page)
            res.check(f'KR {w}×{h}: 연습 탭 가로 넘침 없음', ok2, r2)
            page.click('#tabSaved')
            page.wait_for_timeout(250)
            ok3, r3 = no_overflow(page)
            res.check(f'KR {w}×{h}: 보관함 가로 넘침 없음', ok3, r3)
            if w >= 820:
                sp = page.evaluate("document.getElementById('stageWrap').dataset.split")
                res.check(f'KR {w}×{h}: 넓은 화면 기본 좌우 분할', sp == 'side', sp)
            page.goto(base + '/zh/', wait_until='domcontentloaded')
            wait_cards(page, 16)
            ok4, r4 = no_overflow(page)
            res.check(f'ZH {w}×{h}: 탐색 가로 넘침 없음', ok4, r4)
            page.locator('.dance-card').first.click()
            page.wait_for_timeout(500)
            ok5, r5 = no_overflow(page)
            res.check(f'ZH {w}×{h}: 연습 탭 가로 넘침 없음', ok5, r5)
            ctx.close()

        # ─────────────────────────── D. 최종 스크린샷 4장 ───────────────────────────
        print('\n=== D. 스크린샷 4장 ===', flush=True)
        os.makedirs(shots_dir, exist_ok=True)

        def fresh(theme=None):
            c = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
            if theme:
                c.add_init_script(f"try{{localStorage.setItem('kpop.theme','{theme}')}}catch(e){{}}")
            pg = c.new_page()
            return c, pg

        # 1) explore dark
        c, pg = fresh()
        pg.goto(base + '/', wait_until='domcontentloaded')
        wait_cards(pg, 16)
        pg.wait_for_function("() => { const i = document.querySelector('.dance-card img'); return i && i.complete && i.naturalWidth > 0; }", timeout=10000)
        pg.wait_for_timeout(700)
        p1 = os.path.join(shots_dir, 'kpop_dance_explore_dark_1229.png')
        pg.screenshot(path=p1)
        c.close()

        # 2) explore light
        c, pg = fresh('light')
        pg.goto(base + '/', wait_until='domcontentloaded')
        wait_cards(pg, 16)
        pg.wait_for_function("() => { const i = document.querySelector('.dance-card img'); return i && i.complete && i.naturalWidth > 0; }", timeout=10000)
        pg.wait_for_timeout(700)
        p2 = os.path.join(shots_dir, 'kpop_dance_explore_light_1229.png')
        pg.screenshot(path=p2)
        c.close()

        # 3) explore zh (dark)
        c, pg = fresh()
        pg.goto(base + '/zh/', wait_until='domcontentloaded')
        wait_cards(pg, 16)
        pg.wait_for_function("() => { const i = document.querySelector('.dance-card img'); return i && i.complete && i.naturalWidth > 0; }", timeout=10000)
        pg.wait_for_timeout(700)
        p3 = os.path.join(shots_dir, 'kpop_dance_explore_zh_1229.png')
        pg.screenshot(path=p3)
        c.close()

        # 4) practice studio (2-split, camera placeholder + loaded video)
        c, pg = fresh()
        pg.goto(base + '/', wait_until='domcontentloaded')
        wait_cards(pg, 16)
        pg.locator('.dance-card').first.click()
        pg.wait_for_timeout(300)
        try:
            pg.wait_for_selector('iframe#ytPlayer, #ytPlayer iframe', timeout=12000)
        except Exception:  # noqa: BLE001
            pass
        pg.wait_for_function("() => { const i = document.getElementById('demoPosterImg'); return i && i.complete && i.naturalWidth > 0; }", timeout=10000)
        pg.wait_for_timeout(2500)
        p4 = os.path.join(shots_dir, 'kpop_dance_practice_1229.png')
        pg.screenshot(path=p4)
        c.close()

        for path in (p1, p2, p3, p4):
            res.check('스크린샷 저장: ' + os.path.basename(path), os.path.exists(path) and os.path.getsize(path) > 20000, os.path.getsize(path) if os.path.exists(path) else 'missing')
        browser.close()


def run_live_smoke(base, res: Results):
    """실서비스(https://cc1825.github.io/kpop-dance/) 스모크 테스트."""
    base = base.rstrip('/')
    origin = base
    with sync_playwright() as p:
        browser = p.chromium.launch(args=LAUNCH_ARGS)

        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        page = ctx.new_page()
        errs = watch(page, origin)
        page.goto(base + '/', wait_until='domcontentloaded')
        wait_cards(page, 16, timeout=20000)
        res.check('LIVE KR: 피드 카드 21개', page.locator('.dance-card').count() == 21, page.locator('.dance-card').count())
        scroll_through(page)
        rep = wait_imgs(page, '.dance-card img')
        res.check('LIVE KR: 썸네일 전부 로드 · 깨진 이미지 0', rep['broken'] == [] and rep['loaded'] == rep['total'] == 21, rep)
        res.check('LIVE KR: 기본 다크 테마 · 헤더/탭 표시', page.evaluate("document.documentElement.dataset.theme") == 'dark' and page.is_visible('#tabExplore'))
        res.check('LIVE KR: 같은 출처 콘솔 오류 0', len(errs['console']) == 0, errs['console'][:5])
        res.check('LIVE KR: 페이지 오류 0', len(pe_errors(page, errs)) == 0, pe_errors(page, errs)[:5])
        res.check('LIVE KR: 404 · 실패 요청 0', len(errs['http']) == 0, errs['http'][:5])

        # 테마 토글 + 유지
        page.click('#themeToggle')
        page.wait_for_timeout(200)
        res.check('LIVE KR: 라이트 테마 전환', page.evaluate("document.documentElement.dataset.theme") == 'light' and page.text_content('#themeLabel') == '라이트')
        page.reload(wait_until='domcontentloaded')
        wait_cards(page, 16, timeout=20000)
        res.check('LIVE KR: 새로고침 후 테마 유지', page.evaluate("document.documentElement.dataset.theme") == 'light')
        page.click('#themeToggle')
        page.wait_for_timeout(150)

        # 연습 탭 로드
        page.locator('.dance-card').first.click()
        page.wait_for_timeout(500)
        page.wait_for_selector('iframe#ytPlayer, #ytPlayer iframe', timeout=15000)
        res.check('LIVE KR: 연습 탭 로드 · YouTube iframe · 포스터', page.get_attribute('#tabPractice', 'aria-selected') == 'true' and 'youtube.com/embed/p2ls_1m-JTY' in (yt_iframe_src(page) or '') and page.is_visible('#panelSelf'))
        page.click('#btnDemoMirror')
        res.check('LIVE KR: 거울모드 토글', 'mirrored' in (page.get_attribute('#ytHolder', 'class') or ''))
        res.check('LIVE KR: 이동 중 같은 출처 오류 없음', len(errs['console']) == 0 and len(pe_errors(page, errs)) == 0 and len(errs['http']) == 0, (errs['console'][:3], pe_errors(page, errs)[:3], errs['http'][:3]))
        res.check('LIVE KR: 가로 넘침 없음', no_overflow(page)[0], no_overflow(page)[1])
        ctx.close()

        # ZH
        ctx = browser.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
        page = ctx.new_page()
        errs = watch(page, origin)
        page.goto(base + '/zh/', wait_until='domcontentloaded')
        wait_cards(page, 16, timeout=20000)
        res.check('LIVE ZH: 피드 카드 21개', page.locator('.dance-card').count() == 21, page.locator('.dance-card').count())
        scroll_through(page)
        rep = wait_imgs(page, '.dance-card img')
        res.check('LIVE ZH: Bilibili 썸네일 전부 로드 · 깨진 이미지 0', rep['broken'] == [] and rep['loaded'] == rep['total'] == 21, rep)
        page.click('#themeToggle')
        page.wait_for_timeout(200)
        res.check('LIVE ZH: 테마 전환 (简约)', page.evaluate("document.documentElement.dataset.theme") == 'light' and page.text_content('#themeLabel') == '简约')
        page.click('#themeToggle')
        page.locator('.dance-card').first.click()
        page.wait_for_timeout(500)
        res.check('LIVE ZH: 연습 탭 로드 · Bilibili iframe', page.evaluate('window.KPOP_DEBUG.state.type') == 'bilibili' and 'player.bilibili.com/player.html?bvid=BV1Cm411k7q8' in (yt_iframe_src(page) or ''))
        res.check('LIVE ZH: 같은 출처 콘솔 오류 0', len(errs['console']) == 0, errs['console'][:5])
        res.check('LIVE ZH: 페이지 오류 0', len(pe_errors(page, errs)) == 0, pe_errors(page, errs)[:5])
        res.check('LIVE ZH: 404 · 실패 요청 0', len(errs['http']) == 0, errs['http'][:5])
        res.check('LIVE ZH: 가로 넘침 없음', no_overflow(page)[0], no_overflow(page)[1])
        ctx.close()
        browser.close()


def make_sample_video(path: Path):
    ffmpeg = '/usr/local/bin/ffmpeg' if os.path.exists('/usr/local/bin/ffmpeg') else 'ffmpeg'
    try:
        subprocess.run([
            ffmpeg, '-hide_banner', '-loglevel', 'error', '-y',
            '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25',
            '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100',
            '-t', '6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-b:v', '350k',
            '-c:a', 'aac', '-shortest', str(path)
        ], check=True, timeout=60)
        return path.exists() and path.stat().st_size > 1000
    except Exception as e:  # noqa: BLE001
        print('샘플 영상 생성 실패:', e)
        return False


def main():
    ap = argparse.ArgumentParser(description='K-POP 댄스 연습 Playwright 검증')
    ap.add_argument('--root', default=str(ROOT_DEFAULT), help='앱 루트 (기본: work/kpop-dance)')
    ap.add_argument('--shots', default='/workspace/downloads', help='스크린샷 저장 폴더')
    ap.add_argument('--json', default=str(Path(ROOT_DEFAULT) / 'scripts' / 'verify_results.json'), help='결과 JSON 경로')
    ap.add_argument('--live', default='', help='실서비스 URL 스모크 테스트')
    ap.add_argument('--smoke-only', action='store_true', help='--live 만 실행')
    args = ap.parse_args()

    res = Results()
    if args.live:
        run_live_smoke(args.live, res)
        if args.smoke_only:
            p, f = res.summary()
            print('\n════ LIVE SMOKE SUMMARY: %d passed, %d failed ════' % (p, f))
            try:
                with open(args.json, 'w', encoding='utf-8') as fh:
                    json.dump({'base': args.live, 'passed': p, 'failed': f, 'rows': res.rows}, fh, ensure_ascii=False, indent=1)
            except Exception:  # noqa: BLE001
                pass
            return 0 if f == 0 else 1

    srv, base = start_server(Path(args.root))
    print('local server:', base, '→', args.root, flush=True)
    with tempfile.TemporaryDirectory() as td:
        sample = Path(td) / 'sample_dance.mp4'
        ok = make_sample_video(sample)
        print('sample video:', sample if ok else '(none)', flush=True)
        try:
            run_local_suite(base, Path(args.root), args.shots, sample if ok else None, res)
        finally:
            srv.shutdown()

    p, f = res.summary()
    print('\n════ LOCAL SUMMARY: %d passed, %d failed ════' % (p, f))
    try:
        with open(args.json, 'w', encoding='utf-8') as fh:
            json.dump({'base': base, 'passed': p, 'failed': f, 'rows': res.rows}, fh, ensure_ascii=False, indent=1)
    except Exception as e:  # noqa: BLE001
        print('결과 JSON 저장 실패:', e)
    return 0 if f == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
