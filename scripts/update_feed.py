#!/usr/bin/env python3
"""data/feed.json 자동 갱신 스크립트 — K-POP 댄스 연습 (K-POP Dance Studio)

하는 일
  1) data/feed.json 의 모든 영상을 실제로 살아 있는지 확인한다.
     - YouTube: oEmbed(200 + title)로 공개·임베드 가능 여부 확인, 썸네일 HEAD 확인
     - Bilibili: api.bilibili.com/x/web-interface/view (code 0, state 0)로 확인
  2) 제목·채널·길이·썸네일·조회수를 최신 값으로 갱신한다.
  3) 죽은(삭제·비공개·재생 불가) 영상은 피드에서 제거한다. (--keep-dead 를 주면 표시만)
  4) updated 타임스탬프를 갱신해 data/feed.json 에 저장한다.

표준 라이브러리만 사용한다 (API 키·설치 없음). 예약 작업 예시:
  0 7 * * 1 cd /path/to/kpop-dance && python3 scripts/update_feed.py

사용법:
  python3 scripts/update_feed.py             # 확인 + 갱신 + 죽은 영상 제거
  python3 scripts/update_feed.py --dry-run   # 결과만 출력 (파일 쓰지 않음)
  python3 scripts/update_feed.py --keep-dead # 죽은 영상도 남겨 두고 'dead': true 표시
  python3 scripts/update_feed.py --feed /path/to/feed.json
"""
import argparse
import datetime
import http.cookiejar
import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")
HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_FEED = os.path.normpath(os.path.join(HERE, "..", "data", "feed.json"))
MIN_ALIVE_PER_LANG = 8  # 안전장치: 갱신 뒤 이보다 적어지면 저장하지 않는다


def http_get(url, timeout=15, headers=None, opener=None, data_only=False):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8"})
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    ctx = ssl.create_default_context()
    try:
        with (opener.open(req, timeout=timeout) if opener else urllib.request.urlopen(req, timeout=timeout, context=ctx)) as res:
            body = res.read() if data_only else b""
            return res.status, body
    except urllib.error.HTTPError as e:
        return e.code, b""
    except Exception as e:  # noqa: BLE001 — 네트워크 예외는 상태 0으로
        return 0, str(e).encode("utf-8", "ignore")


def head_ok(url, timeout=10):
    req = urllib.request.Request(url, headers={"User-Agent": UA}, method="HEAD")
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=ssl.create_default_context()) as res:
            return 200 <= res.status < 300
    except Exception:  # noqa: BLE001
        return False


def check_youtube(vid):
    """YouTube oEmbed로 존재·임베드 가능 여부 확인 → (ok, meta dict)."""
    url = "https://www.youtube.com/oembed?url=" + urllib.parse.quote("https://www.youtube.com/watch?v=" + vid, safe="") + "&format=json"
    status, body = http_get(url, data_only=True)
    if status != 200:
        return False, {}
    try:
        j = json.loads(body.decode("utf-8"))
    except Exception:  # noqa: BLE001
        return False, {}
    if not j.get("title"):
        return False, {}
    meta = {"title": j["title"], "channel": j.get("author_name", "")}
    for q in ("hqdefault", "mqdefault", "default"):
        thumb = f"https://i.ytimg.com/vi/{vid}/{q}.jpg"
        if head_ok(thumb):
            meta["thumb"] = thumb
            break
    # 길이·조회수는 watch 페이지에서 시도(차단 시 기존 값 유지)
    status2, body2 = http_get("https://www.youtube.com/watch?v=" + vid + "&hl=ko", data_only=True)
    if status2 == 200 and body2:
        html = body2.decode("utf-8", "ignore")
        m = re.search(r'"lengthSeconds":"(\d+)"', html)
        if m:
            meta["duration"] = int(m.group(1))
        m = re.search(r'"viewCount":"(\d+)"', html)
        if m:
            meta["views"] = int(m.group(1))
    return True, meta


class Bili:
    """Bilibili view API 확인기 (buvid 쿠키 워밍업 포함)."""

    def __init__(self):
        cj = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cj))
        try:
            http_get("https://www.bilibili.com/", opener=self.opener)
        except Exception:  # noqa: BLE001
            pass

    def check(self, bvid):
        url = "https://api.bilibili.com/x/web-interface/view?bvid=" + urllib.parse.quote(bvid)
        status, body = http_get(url, headers={"Referer": "https://www.bilibili.com/"}, opener=self.opener, data_only=True)
        if status != 200:
            return False, {}
        try:
            j = json.loads(body.decode("utf-8"))
        except Exception:  # noqa: BLE001
            return False, {}
        data = j.get("data") or {}
        if j.get("code") != 0 or data.get("bvid") != bvid:
            return False, {}
        if data.get("state") not in (0, None):  # 0 = 정상 공개
            return False, {}
        pic = (data.get("pic") or "").replace("http://", "https://")
        meta = {
            "title": data.get("title", ""),
            "channel": (data.get("owner") or {}).get("name", ""),
            "duration": int(data.get("duration") or 0),
            "views": int((data.get("stat") or {}).get("view") or 0),
            "thumb": pic,
        }
        return True, meta


def refresh(feed, dry_run=False, keep_dead=False):
    now = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=8))).replace(microsecond=0).isoformat()
    bili = Bili()
    report = {}
    for lang in ("ko", "zh"):
        block = feed.get(lang) or {}
        videos = block.get("videos") or []
        alive, dead = [], []
        for v in videos:
            platform = v.get("platform")
            vid = v.get("vid")
            ok, meta = (False, {})
            if platform == "youtube":
                ok, meta = check_youtube(vid)
            elif platform == "bilibili":
                ok, meta = bili.check(vid)
            if ok:
                for k in ("title", "channel", "thumb", "duration", "views"):
                    if meta.get(k):
                        v[k] = meta[k]
                v.pop("dead", None)
                alive.append(v)
            else:
                v["dead"] = True
                dead.append(v)
            time.sleep(0.15)
        if not keep_dead:
            videos = alive
        else:
            videos = alive + dead
        block["videos"] = videos
        feed[lang] = block
        report[lang] = {"checked": len(videos) if keep_dead else len(alive) + len(dead), "alive": len(alive), "dead": len(dead)}
        if not dry_run and len(alive) < MIN_ALIVE_PER_LANG:
            raise SystemExit(f"[중단] {lang} 살아 있는 영상이 {len(alive)}개뿐이에요(< {MIN_ALIVE_PER_LANG}). 파일을 저장하지 않았습니다.")
    if not dry_run:
        feed["updated"] = now
    return report, now


def main():
    ap = argparse.ArgumentParser(description="K-POP 댄스 연습 data/feed.json 검증·갱신")
    ap.add_argument("--feed", default=DEFAULT_FEED, help="feed.json 경로")
    ap.add_argument("--dry-run", action="store_true", help="결과만 출력하고 저장하지 않음")
    ap.add_argument("--keep-dead", action="store_true", help="죽은 영상을 지우지 않고 dead:true 로 표시")
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()

    with open(args.feed, "r", encoding="utf-8") as f:
        feed = json.load(f)

    report, now = refresh(feed, dry_run=args.dry_run, keep_dead=args.keep_dead)

    if not args.quiet:
        for lang, r in report.items():
            print(f"[{lang}] checked={r['checked']} alive={r['alive']} dead={r['dead']}")
        print(("(dry-run) " if args.dry_run else "") + "updated=" + now)

    if not args.dry_run:
        tmp = args.feed + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(feed, f, ensure_ascii=False, indent=2)
            f.write("\n")
        os.replace(tmp, args.feed)
        print("saved:", args.feed)
    return 0


if __name__ == "__main__":
    sys.exit(main())
