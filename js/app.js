/* ═══════════════════════════════════════════════════════════════
   K-POP 댄스 연습 · K-POP Dance Studio
   탐색 피드 · 연습 스튜디오(YouTube / Bilibili / 내 영상) · 보관함
   - 정적 HTML/CSS/JS 전용 (빌드 도구·API 키·유료 서비스 없음)
   - 카메라 트래킹·2분할 녹화 엔진은 cc1825/taichi 검증 모듈 재사용
   ═══════════════════════════════════════════════════════════════ */
(() => {
'use strict';

const $ = id => document.getElementById(id);
const LANG = window.KPOP_LANG === 'zh' ? 'zh' : 'ko';
const BASE = window.KPOP_BASE || '';
const L = (ko, zh) => (LANG === 'zh' ? zh : ko);
const IS_ZH = LANG === 'zh';

/* 플랫폼 설정 — KR 모드는 YouTube, ZH 모드는 Bilibili 로 깔끔하게 나눈다 */
const PLATFORM = IS_ZH
  ? {
      key: 'bilibili', label: 'Bilibili', badge: 'Bilibili',
      searchBase: 'https://search.bilibili.com/all?keyword=',
      defaultQuery: 'K-pop 舞蹈 镜面教学',
      searchVerb: q => (q ? `在 B站搜索“${q}”` : '在 Bilibili 直接搜索'),
      emptySearch: '在 B站搜索'
    }
  : {
      key: 'youtube', label: 'YouTube', badge: 'YouTube',
      searchBase: 'https://www.youtube.com/results?search_query=',
      defaultQuery: 'K-POP 안무 거울모드',
      searchVerb: q => (q ? `‘${q}’ YouTube에서 검색` : 'YouTube에서 직접 검색'),
      emptySearch: 'YouTube에서 검색'
    };

const CATEGORY_LABEL = {
  challenge: L('챌린지', '翻跳挑战'),
  mirror: L('안무 거울모드', '镜面扒舞'),
  basic: L('기초·루틴', '基础跟练')
};
const DIFF_LABEL = {
  easy: L('입문', '入门'),
  medium: L('중급', '进阶'),
  hard: L('고급', '高阶')
};
const DIFF_DOTS = { easy: 1, medium: 2, hard: 3 };

/* ───────────── 작은 유틸 ───────────── */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const pad2 = n => String(n).padStart(2, '0');
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fmtClock(sec) {
  sec = Math.max(0, sec || 0);
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${m}:${pad2(s)}`;
}
function fmtFine(sec) {
  sec = Math.max(0, sec || 0);
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  const d = Math.floor((sec - Math.floor(sec)) * 10);
  return `${m}:${pad2(s)}.${d}`;
}
function fmtDate(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return `${d.getFullYear()}.${pad2(d.getMonth() + 1)}.${pad2(d.getDate())}`;
}
function fmtWhen(ts) {
  const d = new Date(ts), now = new Date();
  const hm = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  const sameDay = d.toDateString() === now.toDateString();
  if (sameDay) return L(`오늘 ${hm}`, `今天 ${hm}`);
  const y = new Date(now.getTime() - 86400000);
  if (d.toDateString() === y.toDateString()) return L(`어제 ${hm}`, `昨天 ${hm}`);
  return `${d.getMonth() + 1}.${d.getDate()} ${hm}`;
}
let toastTimer = 0;
function toast(msg, ms = 2800) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}
function waitEvent(el, evt, timeout = 5000) {
  return new Promise((res, rej) => {
    let done = false;
    const on = e => { if (done) return; done = true; clearTimeout(timer); el.removeEventListener(evt, on); res(e); };
    const timer = setTimeout(() => { if (done) return; done = true; el.removeEventListener(evt, on); rej(new Error('timeout ' + evt)); }, timeout);
    el.addEventListener(evt, on);
  });
}
function waitSeek(video, timeout = 2500) {
  return new Promise(res => {
    let done = false;
    const finish = v => { if (done) return; done = true; video.removeEventListener('seeked', finish); res(v); };
    const on = () => finish(true);
    video.addEventListener('seeked', on);
    setTimeout(() => { if (!done && !video.seeking && video.readyState >= 1) finish(true); }, 80);
    setTimeout(() => finish(false), timeout);
  });
}
function roundRectPath(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  g.beginPath(); g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/* ───────────── 코덱 자동 선택 ───────────── */
const MIME_CANDIDATES = [
  ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'mp4'],
  ['video/mp4;codecs=avc1.4D401F,mp4a.40.2', 'mp4'],
  ['video/mp4;codecs=avc1,mp4a.40.2', 'mp4'],
  ['video/mp4;codecs=mp4a.40.2', 'mp4'],
  ['video/webm;codecs=vp9,opus', 'webm'],
  ['video/webm;codecs=vp8,opus', 'webm'],
  ['video/webm', 'webm']
];
function pickRecorderMime() {
  if (!window.MediaRecorder) return { mime: '', ext: 'webm' };
  for (const [m, ext] of MIME_CANDIDATES) {
    try { if (MediaRecorder.isTypeSupported(m)) return { mime: m, ext }; } catch (e) { /* skip */ }
  }
  return { mime: '', ext: 'webm' };
}
function extFromMime(m) {
  if (!m) return '';
  if (m.includes('mp4')) return 'mp4';
  if (m.includes('webm')) return 'webm';
  return '';
}

/* ───────────── 링크 파싱 ───────────── */
function parseYouTubeId(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/|v\/))([A-Za-z0-9_-]{11})/);
  if (m) return m[1];
  try {
    const u = new URL(s);
    const v = u.searchParams.get('v');
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v)) return v;
  } catch (e) { /* not url */ }
  return null;
}
function parseBilibili(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const BV = 'BV[0-9A-Za-z]{10}';
  const bare = s.match(new RegExp('^(' + BV + ')$'));
  if (bare) return { bvid: bare[1], page: 1 };
  if (/(?:^|\/\/)(?:b23\.tv|bili2233\.cn)\//i.test(s)) return { short: true };
  let u = null;
  try { u = new URL(s.startsWith('//') ? 'https:' + s : s); } catch (e) { /* not url */ }
  if (u) {
    const host = u.hostname.toLowerCase();
    if (/(^|\.)(b23\.tv|bili2233\.cn)$/.test(host)) return { short: true };
    if (/(^|\.)bilibili\.com$/.test(host)) {
      const qb = u.searchParams.get('bvid');
      const m = u.pathname.match(new RegExp('\\/video\\/(' + BV + ')'));
      const bvid = (qb && new RegExp('^' + BV + '$').test(qb)) ? qb : (m ? m[1] : null);
      if (bvid) {
        let page = parseInt(u.searchParams.get('page') || u.searchParams.get('p') || '1', 10);
        if (!(page >= 1)) page = 1;
        return { bvid, page };
      }
    }
  }
  if (/bilibili\.com/i.test(s)) {
    const rawB = s.match(new RegExp('[?&]bvid=(' + BV + ')'));
    const rawM = s.match(new RegExp('\\/video\\/(' + BV + ')'));
    const bvid = rawB ? rawB[1] : (rawM ? rawM[1] : null);
    if (bvid) {
      const pm = s.match(/[?&](?:p|page)=(\d+)/);
      let page = pm ? parseInt(pm[1], 10) : 1;
      if (!(page >= 1)) page = 1;
      return { bvid, page };
    }
  }
  return null;
}

/* ═══════════════════════════════════════════════════════════════
   상태
   ═══════════════════════════════════════════════════════════════ */
const P = {
  type: 'none',                 // 'youtube' | 'bilibili' | 'custom' | 'none'
  meta: null,                   // 현재 불러온 영상 {key, platform, vid, title, channel, thumb, category, mirror, duration, url}
  url: null,                    // custom 영상 objectURL
  speed: 1, mirror: false, split: 'stack', swap: false, recMode: 'split',
  ab: { a: null, b: null, on: false },
  countdown: true, demoAudible: true, micOn: false,
  yt: { id: null, url: null, player: null, ready: false, time: 0, duration: 0, state: -1, failed: false, mockTime: null },
  bili: { bvid: null, page: 1 },
  cam: {
    stream: null, on: false, facing: 'user',
    lensPref: 'max', lensKind: 'wide', lensLabel: '',
    zoom: null, zoomMin: null, zoomMax: null, hasZoom: false, canUltra: null
  },
  track: {
    on: false, cx: 0.5, cy: 0.46, rawX: 0.5, rawY: 0.46, conf: 0, lowFrames: 0,
    canvas: null, ctx: null, prev: null, bg: null, fgFrames: null, bgReady: false, tone: null, last: 0, rafId: 0
  },
  audio: { ctx: null, dest: null, demoGain: null, micGain: null, demoSrc: null, micSrc: null, micStream: null },
  rec: { active: false, recorder: null, chunks: [], canvas: null, drawId: 0, timer: 0, startTs: 0, mime: '', ext: '', mode: 'split', W: 0, H: 0, sourceSnapshot: null },
  clips: [],           // 이번 세션 녹화본 [{blob,file?,name,url,duration,label,createdAt,thumb}]
  lastClip: null,
  feed: { videos: [], updated: '', cat: 'all', q: '', loaded: false, failed: false },
  favs: [],            // [{key,title,channel,thumb,platform,vid,duration,category,difficulty,mirror,url}]
  recent: [],          // [{key,title,channel,thumb,platform,vid,duration,category,difficulty,mirror,url,ts}]
  links: [],           // [{platform,vid,url,title,channel,thumb,added}]
  tab: 'explore',
  theme: 'dark'
};

/* ═══════════════════════════════════════════════════════════════
   localStorage
   ═══════════════════════════════════════════════════════════════ */
function lsGet(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch (e) { return fallback; }
}
function lsSet(key, val) {
  try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* ignore */ }
}
function loadUserData() {
  P.favs = lsGet('kpop.favs', []);
  P.recent = lsGet('kpop.recent', []);
  P.links = lsGet('kpop.links', []);
  if (!Array.isArray(P.favs)) P.favs = [];
  if (!Array.isArray(P.recent)) P.recent = [];
  if (!Array.isArray(P.links)) P.links = [];
  try {
    const r = localStorage.getItem('kpop.trackOn');
    if (r === '1') P.track.on = true;
    const lp = localStorage.getItem('kpop.lensPref');
    if (lp === 'max' || lp === 'wide') P.cam.lensPref = lp;
    const m = localStorage.getItem('kpop.mirror');
    if (m === '1') P.mirror = true;
    const sp = localStorage.getItem('kpop.split');
    if (sp === 'side' || sp === 'stack') P.split = sp;
    if (window.innerWidth >= 768 && !sp) P.split = 'side';
  } catch (e) { /* ignore */ }
}
function savePrefs() {
  try {
    localStorage.setItem('kpop.trackOn', P.track.on ? '1' : '0');
    localStorage.setItem('kpop.lensPref', P.cam.lensPref);
    localStorage.setItem('kpop.mirror', P.mirror ? '1' : '0');
    localStorage.setItem('kpop.split', P.split);
  } catch (e) { /* ignore */ }
}

/* ═══════════════════════════════════════════════════════════════
   테마
   ═══════════════════════════════════════════════════════════════ */
const THEME_META = {
  dark: { label: L('다크', '霓虹'), color: '#080a12' },
  light: { label: L('라이트', '简约'), color: '#f6f3ed' }
};
function applyTheme(theme, save) {
  theme = theme === 'light' ? 'light' : 'dark';
  P.theme = theme;
  document.documentElement.dataset.theme = theme;
  $('themeLabel').textContent = THEME_META[theme].label;
  const meta = $('themeColorMeta');
  if (meta) meta.setAttribute('content', THEME_META[theme].color);
  const tg = $('themeToggle');
  if (tg) tg.setAttribute('aria-label', theme === 'dark' ? L('라이트 테마로 바꾸기', '切换到简约浅色主题') : L('다크 테마로 바꾸기', '切换到霓虹暗色主题'));
  if (save) { try { localStorage.setItem('kpop.theme', theme); } catch (e) { /* ignore */ } }
}

/* ═══════════════════════════════════════════════════════════════
   탭 전환
   ═══════════════════════════════════════════════════════════════ */
const VIEWS = { explore: 'viewExplore', practice: 'viewPractice', saved: 'viewSaved' };
const TABS = { explore: 'tabExplore', practice: 'tabPractice', saved: 'tabSaved' };

function showTab(tab) {
  if (!VIEWS[tab]) return;
  if (P.rec.active && tab !== 'practice') {
    toast(L('녹화 중에는 화면을 옮길 수 없어요. 녹화를 먼저 종료해 주세요.', '录制中无法切换画面，请先结束录制。'));
    return;
  }
  if (tab === P.tab) return;
  if (P.tab === 'practice' && !P.rec.active) demoPause();
  P.tab = tab;
  document.body.dataset.tab = tab;
  Object.keys(VIEWS).forEach(k => {
    const v = $(VIEWS[k]);
    const on = k === tab;
    v.hidden = !on;
    v.classList.toggle('is-active', on);
    const t = $(TABS[k]);
    t.classList.toggle('is-active', on);
    t.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  if (tab === 'practice' && P.type === 'none' && P.feed.videos.length) {
    openItem(P.feed.videos[0], { silent: true });
  }
  if (tab === 'saved') renderSaved();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

/* ═══════════════════════════════════════════════════════════════
   탐색 피드
   ═══════════════════════════════════════════════════════════════ */
async function loadFeed(force) {
  if (P.feed.loaded && !force) { renderFeed(); return; }
  P.feed.failed = false;
  try {
    const res = await fetch(BASE + 'data/feed.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('feed ' + res.status);
    const data = await res.json();
    const langBlock = data[LANG] || data.ko || { videos: [] };
    const vids = Array.isArray(langBlock.videos) ? langBlock.videos : [];
    // 자기 플랫폼 영상만 깔끔하게 통과시킨다 (KR=YouTube, ZH=Bilibili)
    P.feed.videos = vids.filter(v => v && v.platform === PLATFORM.key && v.vid);
    P.feed.updated = data.updated || '';
    P.feed.loaded = true;
    P.feed.failed = false;
    renderFeed();
    updateHeroStats();
    if (P.tab === 'practice' && P.type === 'none' && P.feed.videos.length) openItem(P.feed.videos[0], { silent: true });
  } catch (e) {
    P.feed.failed = true;
    $('feedError').hidden = false;
    $('feedEmpty').hidden = true;
    $('feedGrid').innerHTML = '';
    $('feedCount').textContent = L('목록을 불러오지 못했어요', '列表加载失败');
  }
}

function updateHeroStats() {
  const vids = P.feed.videos;
  $('heroCount').textContent = String(vids.length);
  $('heroMirror').textContent = String(vids.filter(v => v.mirror).length);
  const cats = new Set(vids.map(v => v.category));
  $('heroCat').textContent = String(cats.size || 3);
  const upd = fmtDate(P.feed.updated);
  $('feedUpdated').textContent = upd ? L(`업데이트 ${upd}`, `更新于 ${upd}`) : '';
}

function filteredVideos() {
  const q = P.feed.q.trim().toLowerCase();
  const words = q ? q.split(/\s+/).filter(Boolean) : [];
  const cat = P.feed.cat;
  return P.feed.videos.filter(v => {
    if (cat !== 'all' && v.category !== cat) return false;
    if (!words.length) return true;
    const hay = [v.title, v.channel, CATEGORY_LABEL[v.category] || '', DIFF_LABEL[v.difficulty] || '', v.mirror ? '거울모드 镜面 mirrored mirror' : ''].join(' ').toLowerCase();
    return words.every(w => hay.includes(w));
  });
}

function isFav(key) { return P.favs.some(f => f.key === key); }

function cardHTML(v) {
  const key = v.id || `${v.platform}:${v.vid}`;
  const fav = isFav(key);
  const catLabel = CATEGORY_LABEL[v.category] || '';
  const diffLabel = DIFF_LABEL[v.difficulty] || '';
  const dots = DIFF_DOTS[v.difficulty] || 1;
  const dotsHTML = [0, 1, 2].map(i => `<b class="${i < dots ? 'on' : ''}"></b>`).join('');
  return `
  <article class="dance-card" data-key="${esc(key)}" tabindex="0" role="button" aria-label="${esc(v.title)} · ${esc(catLabel)} · ${esc(L('연습하기', '开始练习'))}">
    <div class="thumb">
      <img src="${esc(v.thumb)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">
      <div class="thumb-badges">
        <span class="tb-cat">${esc(catLabel)}</span>
        ${v.mirror && v.category !== 'mirror' ? `<span class="tb-mirror"><svg class="ic"><use href="#i-mirror"/></svg>${esc(L('거울모드', '镜面'))}</span>` : ''}
      </div>
      <button class="thumb-heart ${fav ? 'is-fav' : ''}" type="button" data-fav="${esc(key)}" aria-pressed="${fav ? 'true' : 'false'}" aria-label="${esc(fav ? L('즐겨찾기 해제', '取消收藏') : L('즐겨찾기', '收藏'))}"><svg class="ic"><use href="#i-${fav ? 'heart-fill' : 'heart'}"/></svg></button>
      <span class="tb-diff"><i>${dotsHTML}</i>${esc(diffLabel)}</span>
      <span class="tb-dur">${esc(fmtClock(v.duration))}</span>
    </div>
    <div class="card-body">
      <h3 class="card-title">${esc(v.title)}</h3>
      <div class="card-foot">
        <span class="card-channel">${esc(v.channel)}</span>
        <span class="card-cta">${esc(L('연습하기', '开始练习'))}<svg class="ic"><use href="#i-chevron"/></svg></span>
      </div>
    </div>
  </article>`;
}

function renderFeed() {
  if (!P.feed.loaded) return;
  const list = filteredVideos();
  const total = P.feed.videos.length;
  $('feedError').hidden = true;
  $('feedGrid').innerHTML = list.map(cardHTML).join('');
  const filtered = P.feed.q.trim() || P.feed.cat !== 'all';
  $('feedCount').textContent = filtered
    ? L(`${list.length} / ${total}개 영상`, `${list.length} / ${total} 个视频`)
    : L(`${total}개 영상`, `${total} 个视频`);
  $('feedEmpty').hidden = !(list.length === 0);
}

function wireFeed() {
  const grid = $('feedGrid');
  grid.addEventListener('click', e => {
    const favBtn = e.target.closest('[data-fav]');
    if (favBtn) {
      e.stopPropagation();
      toggleFavByKey(favBtn.dataset.fav);
      return;
    }
    const card = e.target.closest('.dance-card');
    if (card) {
      const v = P.feed.videos.find(x => (x.id || `${x.platform}:${x.vid}`) === card.dataset.key);
      if (v) openItem(v);
    }
  });
  grid.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('.dance-card');
    if (!card || e.target.closest('[data-fav]')) return;
    e.preventDefault();
    const v = P.feed.videos.find(x => (x.id || `${x.platform}:${x.vid}`) === card.dataset.key);
    if (v) openItem(v);
  });

  const search = $('feedSearch');
  search.addEventListener('input', () => {
    P.feed.q = search.value;
    $('searchClear').hidden = !search.value;
    updateExtSearch();
    renderFeed();
  });
  $('searchClear').addEventListener('click', () => {
    search.value = ''; P.feed.q = '';
    $('searchClear').hidden = true;
    updateExtSearch(); renderFeed(); search.focus();
  });
  $('catChips').addEventListener('click', e => {
    const b = e.target.closest('button[data-cat]');
    if (!b) return;
    P.feed.cat = b.dataset.cat;
    $('catChips').querySelectorAll('button').forEach(x => {
      const on = x === b;
      x.classList.toggle('is-active', on);
      x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    renderFeed();
  });
  $('feedEmptyReset').addEventListener('click', () => {
    P.feed.q = ''; P.feed.cat = 'all';
    search.value = ''; $('searchClear').hidden = true;
    $('catChips').querySelectorAll('button').forEach(x => {
      const on = x.dataset.cat === 'all';
      x.classList.toggle('is-active', on);
      x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    updateExtSearch(); renderFeed();
  });
  $('feedRetry').addEventListener('click', () => { P.feed.loaded = false; $('feedError').hidden = true; loadFeed(true); });
}

function updateExtSearch() {
  const q = P.feed.q.trim();
  const url = PLATFORM.searchBase + encodeURIComponent(q || PLATFORM.defaultQuery);
  const a = $('extSearch'), b = $('feedEmptyExt');
  if (a) a.href = url;
  if (b) { b.href = url; b.textContent = PLATFORM.emptySearch; }
  const lab = $('extSearchLabel');
  if (lab) lab.textContent = PLATFORM.searchVerb(q);
}

/* ───────────── 즐겨찾기 ───────────── */
function snapshotOf(v) {
  return {
    key: v.id || v.key || `${v.platform}:${v.vid}`,
    platform: v.platform, vid: v.vid, title: v.title, channel: v.channel,
    thumb: v.thumb || '', duration: v.duration || 0,
    category: v.category || '', difficulty: v.difficulty || '', mirror: !!v.mirror,
    url: v.url || ''
  };
}
function toggleFavByKey(key) {
  let src = P.feed.videos.find(x => (x.id || `${x.platform}:${x.vid}`) === key) || P.recent.find(x => x.key === key);
  const idx = P.favs.findIndex(f => f.key === key);
  if (idx >= 0) {
    P.favs.splice(idx, 1);
    lsSet('kpop.favs', P.favs);
    toast(L('즐겨찾기에서 뺐어요.', '已取消收藏。'));
  } else if (src) {
    P.favs.unshift(snapshotOf(src));
    lsSet('kpop.favs', P.favs);
    toast(L('즐겨찾기에 저장했어요. 보관함에서 다시 볼 수 있어요.', '已收藏，可在收藏夹里再找到。'));
  }
  // 화면 갱신
  document.querySelectorAll(`[data-fav]`).forEach(btn => {
    if (btn.dataset.fav !== key) return;
    const fav = isFav(key);
    btn.classList.toggle('is-fav', fav);
    btn.setAttribute('aria-pressed', fav ? 'true' : 'false');
    btn.setAttribute('aria-label', fav ? L('즐겨찾기 해제', '取消收藏') : L('즐겨찾기', '收藏'));
    const use = btn.querySelector('use');
    if (use) use.setAttribute('href', '#i-' + (fav ? 'heart-fill' : 'heart'));
  });
  updateBadge();
  if (P.tab === 'saved') renderSaved();
}
function updateBadge() {
  const n = P.favs.length;
  const b = $('savedBadge');
  if (!b) return;
  b.hidden = n === 0;
  b.textContent = String(n);
}

/* ───────────── 최근 연습 ───────────── */
function addRecent(v) {
  const key = v.id || v.key || `${v.platform}:${v.vid}`;
  const item = Object.assign(snapshotOf(Object.assign({}, v, { key })), { ts: Date.now() });
  P.recent = [item, ...P.recent.filter(x => x.key !== key)].slice(0, 12);
  lsSet('kpop.recent', P.recent);
}

/* ═══════════════════════════════════════════════════════════════
   연습 화면 — 소스 불러오기
   ═══════════════════════════════════════════════════════════════ */
const demoVideo = () => $('demoVideo');
const selfVideo = () => $('selfVideo');

function isYtMode() { return P.type === 'youtube'; }
function isBiliMode() { return P.type === 'bilibili'; }
function isEmbedMode() { return isYtMode() || isBiliMode(); }

function setDemoPlaceholder(msg, isError) {
  const ph = $('demoPlaceholder');
  ph.hidden = false;
  ph.classList.toggle('is-error', !!isError);
  const p = ph.querySelector('p');
  if (p && msg) p.textContent = msg;
}

/* ── 포스터(썸네일 커버) ── */
function showPoster(thumb, note) {
  const p = $('demoPoster'), img = $('demoPosterImg');
  if (thumb) { img.src = thumb; img.hidden = false; }
  else { img.removeAttribute('src'); img.hidden = true; }
  $('demoPosterNote').textContent = note || L('탭하여 재생', '点击播放');
  p.classList.remove('is-busy', 'is-error');
  p.hidden = false;
}
function hidePoster() { $('demoPoster').hidden = true; }
function setPosterNote(txt) { const n = $('demoPosterNote'); if (n) n.textContent = txt; }

function onPosterClick() {
  if (isYtMode()) {
    if (P.yt.failed) {
      if (P.yt.url) window.open(P.yt.url, '_blank', 'noopener');
      toast(L('YouTube에서 영상을 열었어요. 여기서는 카메라 연습을 이어갈 수 있어요.', '已在 YouTube 打开视频，这里可以继续摄像头练习。'), 3600);
      return;
    }
    if (!P.yt.player || !P.yt.ready) { toast(L('플레이어를 준비하고 있어요. 잠시 후 다시 눌러 주세요.', '播放器正在准备中，请稍后再按一次。')); return; }
    ensureAudio();
    hidePoster();
    toggleDemoPlay(true);
  } else if (isBiliMode()) {
    hidePoster();
  }
}

function destroyEmbed() {
  if (P.yt.player) { try { P.yt.player.destroy(); } catch (e) { /* ignore */ } }
  P.yt = { id: null, url: null, player: null, ready: false, time: 0, duration: 0, state: -1, failed: false, mockTime: null };
  P.bili = { bvid: null, page: 1 };
  const holder = $('ytHolder');
  holder.hidden = true;
  holder.classList.remove('mirrored');
  holder.innerHTML = '<div id="ytPlayer"></div>';
  document.body.classList.remove('is-bili');
}

function setNowPlaying() {
  const badge = $('npBadge'), title = $('npTitle'), ch = $('npChannel');
  badge.classList.remove('yt', 'bili', 'local');
  if (isYtMode()) {
    badge.classList.add('yt'); badge.textContent = 'YouTube';
    title.textContent = (P.meta && P.meta.title) || ('YouTube · ' + P.yt.id);
    ch.textContent = (P.meta && P.meta.channel) || L('유튜브 영상', 'YouTube 视频');
  } else if (isBiliMode()) {
    badge.classList.add('bili'); badge.textContent = 'Bilibili';
    title.textContent = (P.meta && P.meta.title) || ('Bilibili · ' + P.bili.bvid);
    ch.textContent = (P.meta && P.meta.channel) || L('B站 영상', 'B站视频');
  } else if (P.type === 'custom') {
    badge.classList.add('local'); badge.textContent = L('내 영상', '我的视频');
    title.textContent = (P.meta && P.meta.title) || L('내 영상', '我的视频');
    ch.textContent = (P.meta && P.meta.channel) || L('기기에서 불러온 영상', '从设备载入的视频');
  } else {
    badge.textContent = PLATFORM.badge;
    title.textContent = L('영상을 준비하고 있어요…', '正在准备视频…');
    ch.textContent = L('탐색 탭에서 마음에 드는 안무를 골라 보세요', '去「探索」挑一支喜欢的舞蹈吧');
  }
}

function loadLocalSource(opts) {
  destroyEmbed();
  P.type = 'custom';
  P.url = opts.url;
  P.meta = { title: opts.name, channel: opts.channel || L('기기에서 불러온 영상', '从设备载入的视频'), thumb: '', platform: 'local', vid: '' };
  hidePoster();
  $('ytHolder').hidden = true;
  const v = demoVideo();
  v.hidden = false;
  resetAb();
  setDemoPlaceholder(L('영상을 준비하고 있어요…', '正在准备视频…'));
  v.pause();
  v.src = opts.url;
  v.load();
  v.playbackRate = P.speed;
  applyDemoMirror();
  updateSourceUI();
  setNowPlaying();
  updateDemoProgress(0);
  updatePlayUI();
  if (P.audio.demoGain) P.audio.demoGain.gain.value = P.demoAudible ? 1 : 0;
}

function loadCustomFile(file) {
  if (file.type && !file.type.startsWith('video/') && !/\.(mp4|mov|webm|m4v|mkv)$/i.test(file.name)) {
    toast(L('영상 파일을 선택해 주세요.', '请选择视频文件。'));
    return;
  }
  const url = URL.createObjectURL(file);
  loadLocalSource({ url, name: file.name, channel: L('내 기기에서 불러온 영상', '从设备导入的视频') });
  addRecent({
    key: 'local:' + file.name + ':' + Date.now(), platform: 'local', vid: '',
    title: file.name, channel: L('내 기기에서 불러온 영상', '从设备导入的视频'), thumb: '', duration: 0, url: ''
  });
  toast(L('내 영상을 불러왔어요. 바로 따라 연습해 보세요.', '已导入我的视频，马上跟着练起来吧。'));
}

/* ── YouTube ── */
let ytApiPromise = null;
function loadYtApi() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve, reject) => {
    window.onYouTubeIframeAPIReady = () => resolve();
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => reject(new Error('YouTube API load failed'));
    document.head.appendChild(s);
    setTimeout(() => reject(new Error('YouTube API timeout')), 12000);
  }).catch(err => { ytApiPromise = null; throw err; });
  return ytApiPromise;
}

async function loadYouTube(id, meta) {
  destroyEmbed();
  P.type = 'youtube';
  P.meta = Object.assign({ platform: 'youtube', vid: id, title: 'YouTube · ' + id, channel: L('유튜브 영상', 'YouTube 视频'), thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`, duration: 0, url: `https://www.youtube.com/watch?v=${id}` }, meta || {});
  P.meta.platform = 'youtube'; P.meta.vid = id;
  if (!P.meta.thumb) P.meta.thumb = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
  P.yt.id = id;
  P.yt.url = `https://www.youtube.com/watch?v=${id}`;
  P.yt.ready = false; P.yt.state = -1; P.yt.time = 0; P.yt.failed = false; P.yt.mockTime = null;
  P.yt.duration = P.meta.duration || 0;
  const v = demoVideo();
  v.pause();
  v.removeAttribute('src');
  v.load();
  v.hidden = true;
  $('ytHolder').hidden = false;
  $('ytHolder').innerHTML = '<div id="ytPlayer"></div>';
  $('demoPlaceholder').hidden = true;
  showPoster(P.meta.thumb, L('탭하여 재생', '点击播放'));
  resetAb();
  updateSourceUI();
  setNowPlaying();
  updateDemoProgress(0);
  updatePlayUI();
  applyDemoMirror();
  try {
    await loadYtApi();
  } catch (e) {
    P.yt.failed = true;
    setPosterNote(L('YouTube에서 열기', '在 YouTube 打开'));
    return;
  }
  if (P.type !== 'youtube' || P.yt.id !== id) return; // 그 사이 다른 소스로 바뀜
  const origin = (location.origin && location.origin !== 'null') ? location.origin : undefined;
  try {
    P.yt.player = new window.YT.Player('ytPlayer', {
      width: '100%', height: '100%', videoId: id,
      playerVars: { autoplay: 0, playsinline: 1, rel: 0, modestbranding: 1, controls: 1, fs: 0, enablejsapi: 1, origin },
      events: {
        onReady: () => {
          P.yt.ready = true;
          try { const d = P.yt.player.getDuration() || 0; if (d > 0) P.yt.duration = d; } catch (e) { /* ignore */ }
          updateDemoProgress(P.yt.time);
          updatePlayUI();
        },
        onStateChange: ev => {
          P.yt.state = ev.data;
          if (window.YT && ev.data === window.YT.PlayerState.PLAYING) {
            P.yt.failed = false;
            hidePoster();
            try { const d = P.yt.player.getDuration() || P.yt.duration; if (d > 0) P.yt.duration = d; } catch (e) { /* ignore */ }
          }
          updatePlayUI();
        },
        onError: () => {
          P.yt.failed = true;
          setPosterNote(L('YouTube에서 열기', '在 YouTube 打开'));
          showPoster(P.meta.thumb, L('YouTube에서 열기', '在 YouTube 打开'));
        }
      }
    });
  } catch (e) {
    P.yt.failed = true;
    setPosterNote(L('YouTube에서 열기', '在 YouTube 打开'));
  }
}

/* YouTube 시간 폴링 (전역 250ms) */
let ytPollLastPlaying = null;
setInterval(() => {
  if (P.type !== 'youtube' || !P.yt.ready || !P.yt.player) return;
  try {
    const t = P.yt.mockTime != null ? P.yt.mockTime : (P.yt.player.getCurrentTime() || 0);
    const dur = P.yt.player.getDuration() || P.yt.duration;
    const st = P.yt.player.getPlayerState();
    P.yt.time = t; P.yt.duration = dur; P.yt.state = st;
    updateDemoProgress(t);
    checkAbLoop(t);
    if (ytPollLastPlaying !== (st === 1)) { ytPollLastPlaying = st === 1; updatePlayUI(); }
  } catch (e) { /* player not ready */ }
}, 250);

/* ── Bilibili ── */
function mountBiliFrame() {
  if (!P.bili.bvid) return;
  const holder = $('ytHolder');
  holder.hidden = false;
  const src = `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(P.bili.bvid)}&page=${P.bili.page}&high_quality=1&danmaku=0&autoplay=0`;
  holder.innerHTML = `<div id="ytPlayer"><iframe src="${src}" title="Bilibili player" allowfullscreen="true" scrolling="no" frameborder="0" allow="autoplay; fullscreen; picture-in-picture"></iframe></div>`;
  const frame = holder.querySelector('iframe');
  if (frame) {
    frame.addEventListener('error', () => {
      if (P.type === 'bilibili') setPosterNote(L('Bilibili 플레이어를 불러오지 못했어요 · 탭하여 다시 시도', 'B站播放器加载失败 · 点击重试'));
    });
  }
}

function loadBilibili(info, meta) {
  destroyEmbed();
  P.type = 'bilibili';
  P.bili = { bvid: info.bvid, page: info.page || 1 };
  const url = `https://www.bilibili.com/video/${info.bvid}/` + (P.bili.page > 1 ? `?p=${P.bili.page}` : '');
  P.meta = Object.assign({ platform: 'bilibili', vid: info.bvid, title: 'Bilibili · ' + info.bvid + (P.bili.page > 1 ? ' P' + P.bili.page : ''), channel: L('B站 영상', 'B站视频'), thumb: '', duration: 0, url }, meta || {});
  P.meta.platform = 'bilibili'; P.meta.vid = info.bvid;
  const v = demoVideo();
  v.pause();
  v.removeAttribute('src');
  v.load();
  v.hidden = true;
  mountBiliFrame();
  $('demoPlaceholder').hidden = true;
  showPoster(P.meta.thumb, L('B站 플레이어 열기', '点击打开 B 站播放器'));
  resetAb();
  updateSourceUI();
  setNowPlaying();
  updateDemoProgress(0);
  updatePlayUI();
  applyDemoMirror();
}

/* ── 피드/보관함에서 영상 열기 ── */
function openItem(v, opts) {
  const silent = !!(opts && opts.silent);
  const key = v.id || v.key || `${v.platform}:${v.vid}`;
  if (!silent) addRecent(Object.assign({}, v, { key }));
  if (v.platform === 'youtube') {
    loadYouTube(v.vid, v);
  } else if (v.platform === 'bilibili') {
    loadBilibili({ bvid: v.vid, page: 1 }, v);
  } else {
    // local (없을 수도 있음)
    loadLocalSource({ url: v.url, name: v.title });
  }
  if (P.tab !== 'practice') {
    if (silent) {
      P.tab = 'explore';
      showTab('practice');
    } else {
      showTab('practice');
    }
  }
  if (!silent && P.tab === 'practice') window.scrollTo({ top: 0, behavior: 'auto' });
}

function openItemByKey(key) {
  const v = P.feed.videos.find(x => (x.id || `${x.platform}:${x.vid}`) === key)
    || P.favs.find(x => x.key === key)
    || P.recent.find(x => x.key === key)
    || P.links.find(x => `link:${x.platform}:${x.vid}` === key || x.key === key);
  if (v) openItem(v);
}

/* ═══════════════════════════════════════════════════════════════
   소스 UI · 재생 제어 · A-B 반복
   ═══════════════════════════════════════════════════════════════ */
function updateSourceUI() {
  const embed = isEmbedMode();
  const notice = $('embedNotice');
  if (isYtMode()) {
    notice.hidden = false;
    notice.innerHTML = L(
      '<b>YouTube 모드</b> — 녹화에는 <b>내 카메라 화면만</b> 담기고 소리는 마이크로 수음해요. 배속 · A–B 반복 · 거울모드는 그대로 쓸 수 있어요.',
      '<b>YouTube 模式</b> — 录制只保存<b>你的摄像头画面</b>，声音请开麦克风收音。倍速、A–B 循环和镜面都可以用。'
    );
  } else if (isBiliMode()) {
    notice.hidden = false;
    notice.innerHTML = L(
      '<b>B站 모드</b> — 재생 · 배속 · 반복은 플레이어 안에서 조작해요. 녹화에는 <b>내 카메라 화면만</b> 담기고 소리는 마이크로 수음해요.',
      '<b>B站 模式</b> — 播放、倍速、循环请在 B 站播放器内操作。录制只保存<b>你的摄像头画面</b>，声音可开麦克风收音。'
    );
  } else if (P.type === 'custom') {
    notice.hidden = false;
    notice.innerHTML = L(
      '<b>내 영상 모드</b> — 불러온 영상의 소리도 녹화에 함께 담겨요. (MP4 · MOV · WebM)',
      '<b>我的视频模式</b> — 导入视频的声音也会一起录入。(MP4 · MOV · WebM)'
    );
  } else {
    notice.hidden = true;
  }
  document.body.classList.toggle('is-bili', P.type === 'bilibili');
  $('lblDemoSound').hidden = embed;
  applyRecModeUI();
}

function effectiveRecMode() {
  return (isEmbedMode() || P.recMode !== 'split') ? 'self' : 'split';
}

function computeRecSize(recMode) {
  if (recMode === 'split') {
    return P.split === 'side' ? { W: 1280, H: 720 } : { W: 720, H: 1280 };
  }
  // 내 모습만: 카메라 영상 비율 그대로(긴 변 1280, 짝수 픽셀)
  const sv = selfVideo();
  const sw = sv.videoWidth || 0, sh = sv.videoHeight || 0;
  if (sw && sh) {
    const sc = 1280 / Math.max(sw, sh);
    return { W: Math.max(2, Math.round(sw * sc / 2) * 2), H: Math.max(2, Math.round(sh * sc / 2) * 2) };
  }
  return { W: 720, H: 1280 };
}

/* 녹화에 쓰이는 '내 모습' 패널의 가로세로 비율 */
function selfPanelAspect() {
  const eff = effectiveRecMode();
  const sz = computeRecSize(eff === 'self' ? 'self' : 'split');
  if (eff === 'self') return sz.W / sz.H;
  return P.split === 'stack' ? sz.W / (sz.H / 2) : (sz.W / 2) / sz.H;
}
function recLandscapeHint() {
  const v = selfVideo();
  const vw = v.videoWidth || 0, vh = v.videoHeight || 0;
  if (!vw || !vh) return false;
  return vh > vw && selfPanelAspect() > 1.02;
}

function applyRecModeUI() {
  const eff = effectiveRecMode();
  $('recModeSeg').querySelectorAll('button[data-recmode]').forEach(b => {
    const on = b.dataset.recmode === eff;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.disabled = b.dataset.recmode === 'split' && isEmbedMode();
  });
  const hint = $('recHint');
  if (!hint) return;
  if (P.type === 'youtube') {
    hint.textContent = L('YouTube 모드예요. 녹화에는 내 카메라 화면만 담기고, 소리는 마이크를 켜서 수음해요.', 'YouTube 模式下只录下你的摄像头画面。声音请开麦克风收音。');
    return;
  }
  if (P.type === 'bilibili') {
    hint.textContent = L('B站 모드예요. 재생 · 배속 · 구간 반복은 플레이어 안에서 조작하고, 녹화에는 내 카메라 화면만 담겨요.', 'B站 模式下，播放、倍速和循环请在播放器内操作，录制只录下你的摄像头画面。');
    return;
  }
  if (P.type === 'none') { hint.textContent = ''; return; }
  let s;
  if (eff === 'self') {
    s = L('녹화 버튼을 누르면 3·2·1 뒤 시범 영상이 재생되며, 녹화 영상에는 내 모습만 담기고 영상 소리도 함께 담겨요.',
          '按下录制后经过 3·2·1，示范视频开始播放；录制画面只包含你的身影，视频声音也会一起录入。');
  } else {
    s = L('녹화 버튼을 누르면 3·2·1 뒤 내 영상과 내 모습이 2분할로 담기고, 영상 소리까지 함께 담겨요.',
          '按下录制后经过 3·2·1，我的视频和你的身影会以 2 分屏一起录入，视频声音也会一起录下。');
  }
  if (P.track.on) s += L(' 🎯 자동 트래킹을 켜면 초광각으로 넓게 찍은 화면 안에서 녹화 창이 내 움직임을 따라 움직이며 화면을 꽉 채워요.', ' 🎯 开启自动跟踪后，录制窗口会在超广角宽幅画面中跟着你移动并铺满画面。');
  else s += L(' 📐 초광각으로 넓게 찍고, 녹화 비율에 맞는 작은 창만 담아 화면을 꽉 채워요.', ' 📐 用超广角宽幅取景，只截取符合录制比例的小窗口并铺满画面。');
  if (recLandscapeHint()) s += L(' 📱 가로 16:9는 폰을 가로로 거치하거나 후면 초광각으로 넓게 잡으면 전신이 덜 잘려요.', ' 📱 录制横屏 16:9 时把手机横放，或用后置超广角取景，全身更不容易被裁掉。');
  hint.textContent = s;
}

function applyDemoMirror() {
  demoVideo().classList.toggle('mirrored', P.mirror);
  $('ytHolder').classList.toggle('mirrored', P.mirror);
  $('demoMirrorTag').hidden = !P.mirror;
  $('btnDemoMirror').setAttribute('aria-pressed', P.mirror ? 'true' : 'false');
}

function demoDuration() {
  if (isYtMode()) return P.yt.duration || 0;
  if (isBiliMode()) return (P.meta && P.meta.duration) || 0;
  const d = demoVideo().duration;
  return isFinite(d) && d > 0 ? d : 0;
}
function demoCurrentTime() {
  if (isYtMode()) return P.yt.time || 0;
  if (isBiliMode()) return 0;
  return demoVideo().currentTime || 0;
}
function demoIsPlaying() {
  if (isYtMode()) return P.yt.state === 1;
  if (isBiliMode()) return false;
  const v = demoVideo();
  return !v.paused && !v.ended;
}

function ensureAudio() {
  if (P.audio.ctx) {
    if (P.audio.ctx.state === 'suspended') P.audio.ctx.resume().catch(() => {});
    return P.audio;
  }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    const ctx = new AC();
    const dest = ctx.createMediaStreamDestination();
    const demoGain = ctx.createGain();
    demoGain.gain.value = P.demoAudible ? 1 : 0;
    demoGain.connect(dest);
    demoGain.connect(ctx.destination);
    const micGain = ctx.createGain();
    micGain.gain.value = 1;
    micGain.connect(dest);
    let demoSrc = null;
    try {
      demoSrc = ctx.createMediaElementSource(demoVideo());
      demoSrc.connect(demoGain);
      demoVideo().muted = false;
    } catch (e) { /* fallback */ }
    P.audio = { ctx, dest, demoGain, micGain, demoSrc, micSrc: null, micStream: null };
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  } catch (e) { return null; }
  return P.audio;
}

function beep(freq, dur = 0.12, gainVal = 0.16) {
  const a = P.audio;
  if (!a || !a.ctx || a.ctx.state !== 'running') return;
  try {
    const o = a.ctx.createOscillator();
    const g = a.ctx.createGain();
    o.type = 'sine'; o.frequency.value = freq;
    g.gain.setValueAtTime(0, a.ctx.currentTime);
    g.gain.linearRampToValueAtTime(gainVal, a.ctx.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, a.ctx.currentTime + dur);
    o.connect(g); g.connect(a.ctx.destination);
    o.start(); o.stop(a.ctx.currentTime + dur + 0.02);
  } catch (e) { /* ignore */ }
}

let playUiCache = null;
function updatePlayUI() {
  const playing = demoIsPlaying();
  if (playUiCache === playing) return;
  playUiCache = playing;
  const btn = $('btnPlay');
  if (!btn) return;
  btn.innerHTML = `<svg class="ic"><use href="#i-${playing ? 'pause' : 'play'}"/></svg><span id="btnPlayLabel">${playing ? L('일시정지', '暂停') : L('연습 시작', '开始练习')}</span>`;
}

async function toggleDemoPlay(force) {
  ensureAudio();
  if (isBiliMode()) {
    toast(L('B站 영상은 플레이어 안의 버튼으로 재생해 주세요.', '请在 B 站播放器内点击播放。'));
    return;
  }
  if (P.type === 'none') return;
  if (isYtMode()) {
    if (P.yt.failed) { onPosterClick(); return; }
    if (!P.yt.player || !P.yt.ready) { toast(L('유튜브 플레이어를 준비하고 있어요. 잠시 후 다시 눌러 주세요.', 'YouTube 播放器正在准备中，请稍后再按一次。')); return; }
    const want = force !== undefined ? force : !(P.yt.state === 1);
    try { want ? P.yt.player.playVideo() : P.yt.player.pauseVideo(); } catch (e) { /* ignore */ }
    if (want) hidePoster();
  } else {
    const v = demoVideo();
    const want = force !== undefined ? force : v.paused;
    if (want) {
      const dur = demoDuration();
      if (v.ended || (dur && v.currentTime >= dur - 0.08)) v.currentTime = 0;
      try { await v.play(); } catch (e) { toast(L('재생을 시작할 수 없어요. 한 번 더 눌러 주세요.', '无法开始播放，请再按一次。')); }
    } else {
      v.pause();
    }
  }
  playUiCache = null;
  updatePlayUI();
}

function demoPause() {
  if (isBiliMode()) {
    if (P.bili.bvid) { mountBiliFrame(); showPoster(P.meta && P.meta.thumb, L('B站 플레이어 열기', '点击打开 B 站播放器')); }
    playUiCache = null;
    updatePlayUI();
    return;
  }
  if (isYtMode()) {
    try { if (P.yt.player && P.yt.ready) P.yt.player.pauseVideo(); } catch (e) { /* ignore */ }
  } else if (P.type === 'custom') {
    try { demoVideo().pause(); } catch (e) { /* ignore */ }
  }
  playUiCache = null;
  updatePlayUI();
}

function seekDemo(t) {
  const dur = demoDuration();
  t = clamp(t, 0, dur || 0);
  if (isBiliMode()) return;
  if (isYtMode()) {
    P.yt.time = t;
    if (P.yt.mockTime != null) P.yt.mockTime = t;
    try { P.yt.player && P.yt.ready && P.yt.player.seekTo(t, true); } catch (e) { /* ignore */ }
  } else {
    try { demoVideo().currentTime = t; } catch (e) { /* ignore */ }
  }
  updateDemoProgress(t);
}

function setDemoSpeed(speed) {
  P.speed = speed;
  if (P.type === 'custom') demoVideo().playbackRate = speed;
  if (isYtMode() && P.yt.ready) { try { P.yt.player.setPlaybackRate(speed); } catch (e) { /* ignore */ } }
  $('speedSeg').querySelectorAll('button').forEach(b => b.classList.toggle('is-active', parseFloat(b.dataset.speed) === speed));
}

function updateDemoProgress(t) {
  const dur = demoDuration();
  const pct = dur ? clamp(t / dur * 100, 0, 100) : 0;
  const seek = $('demoSeek');
  if (seek) {
    seek.value = String(pct);
    seek.style.setProperty('--p', pct.toFixed(2) + '%');
  }
  const dt = $('demoTime');
  if (dt) dt.textContent = `${fmtClock(t)} / ${fmtClock(dur)}`;
  updateAbMarkers();
}

function updateAbMarkers() {
  const dur = demoDuration();
  const { a, b } = P.ab;
  const mka = $('abMarkA'), mkb = $('abMarkB'), zone = $('abZone');
  if (a != null && dur) { mka.hidden = false; mka.style.left = (a / dur * 100) + '%'; } else mka.hidden = true;
  if (b != null && dur) { mkb.hidden = false; mkb.style.left = (b / dur * 100) + '%'; } else mkb.hidden = true;
  if (a != null && b != null && b > a && dur) {
    zone.hidden = false;
    zone.style.left = (a / dur * 100) + '%';
    zone.style.width = ((b - a) / dur * 100) + '%';
  } else zone.hidden = true;
  const info = $('abInfo');
  if (!info) return;
  if (a == null && b == null) info.textContent = L('A–B 반복 꺼짐', 'A–B 循环关闭');
  else if (P.ab.on) info.textContent = L(`A–B 반복 켜짐 · ${fmtFine(a)} → ${fmtFine(b)}`, `A–B 循环开启 · ${fmtFine(a)} → ${fmtFine(b)}`);
  else if (a != null && b != null) info.textContent = L(`A ${fmtFine(a)} → B ${fmtFine(b)} · 반복 대기`, `A ${fmtFine(a)} → B ${fmtFine(b)} · 等待循环`);
  else if (a != null) info.textContent = L(`A ${fmtFine(a)} 지정됨 · B 지점을 지정하세요`, `已设 A ${fmtFine(a)} · 请设定 B 点`);
  else info.textContent = L(`B ${fmtFine(b)} 지정됨 · A 지점을 지정하세요`, `已设 B ${fmtFine(b)} · 请设定 A 点`);
  const tg = $('btnAbToggle');
  tg.textContent = P.ab.on ? L('반복 켜짐', '循环开启') : L('반복 꺼짐', '循环关闭');
  tg.setAttribute('aria-pressed', P.ab.on ? 'true' : 'false');
}

let abRafId = 0;
function resetAb() {
  stopAbLoop();
  P.ab = { a: null, b: null, on: false, seeking: false, seekTimer: 0, resume: false };
  updateAbMarkers();
}
function setAbPoint(which) {
  if (isBiliMode()) return;
  const t = demoCurrentTime();
  const ab = P.ab;
  if (which === 'a') {
    ab.a = t;
    if (ab.b != null && ab.b <= t + 0.2) ab.b = null;
  } else {
    if (ab.a == null) { toast(L('B 지점보다 A 지점을 먼저 지정해 주세요.', '请先设定 A 点，再设定 B 点。')); return; }
    if (t <= ab.a + 0.2) { toast(L('B 지점은 A 지점보다 뒤에 지정해 주세요.', 'B 点请设定在 A 点之后。')); return; }
    ab.b = t;
  }
  if (ab.a != null && ab.b != null && ab.b > ab.a) {
    ab.on = true;
    startAbLoop();
    if (which === 'b' && !isYtMode()) {
      const v = demoVideo();
      if (!v.paused && v.currentTime >= ab.b - 0.05) abReturnToA();
    }
    toast(L(`A–B 구간 반복을 켰어요 · ${fmtFine(ab.a)} → ${fmtFine(ab.b)}`, `已开启 A–B 区间循环 · ${fmtFine(ab.a)} → ${fmtFine(ab.b)}`));
  } else {
    ab.on = false;
    stopAbLoop();
  }
  updateAbMarkers();
  updateDemoProgress(t);
}
function abReturnToA() {
  const ab = P.ab;
  if (ab.seeking || ab.a == null) return;
  const v = demoVideo();
  ab.seeking = true;
  ab.resume = !v.paused || v.ended;
  clearTimeout(ab.seekTimer);
  ab.seekTimer = setTimeout(() => { ab.seeking = false; }, 700);
  try { v.currentTime = ab.a; } catch (e) { ab.seeking = false; }
  updateDemoProgress(ab.a);
  if (ab.resume && v.paused) v.play().catch(() => {});
}
function startAbLoop() {
  if (abRafId || isYtMode()) return;
  const step = () => {
    abRafId = 0;
    if (!P.ab.on) return;
    const v = demoVideo();
    if (!P.ab.seeking) {
      if (v.ended) abReturnToA();
      else if (!v.paused) checkAbLoop(v.currentTime);
    }
    if (P.ab.on) abRafId = requestAnimationFrame(step);
  };
  abRafId = requestAnimationFrame(step);
}
function stopAbLoop() {
  if (abRafId) { cancelAnimationFrame(abRafId); abRafId = 0; }
  if (P.ab) { P.ab.seeking = false; clearTimeout(P.ab.seekTimer); }
}
function checkAbLoop(t) {
  const { a, b, on } = P.ab;
  if (!on || a == null || b == null || !(b > a)) return;
  if (t < b - 0.05) return;
  if (isYtMode()) seekDemo(a);
  else abReturnToA();
}

/* ═══════════════════════════════════════════════════════════════
   카메라 (최대 광각: 초광각 렌즈 우선 선택 + 최소 줌 배율)
   ═══════════════════════════════════════════════════════════════ */
const CAM_PLACEHOLDER_HTML = L('전면 카메라를 켜면<br>거울처럼 내 모습을 보며 따라 해요', '打开前置摄像头后，<br>就像照镜子一样看着自己跟练');
const CAM_ULTRA_RE = /ultra[\s_-]*wide|ultra[\s_-]*grande|超广角|超廣角|초광각|울트라\s*와이드|超広角/i;
const CAM_TELE_RE = /telephoto|tele\b|望远|望遠|망원|長焦|长焦|遠攝|远摄/i;
const CAM_FRONT_RE = /front|前置|전면|前面|フロント/i;
const CAM_BACK_RE = /back|rear|后置|後置|후면|背面|後|リア/i;

function zoomText(z) { return Number.isFinite(z) ? (Math.round(z * 10) / 10) + '×' : ''; }
function camDeviceFacing(label) {
  const s = String(label || '');
  if (CAM_FRONT_RE.test(s)) return 'user';
  if (CAM_BACK_RE.test(s)) return 'environment';
  return '';
}
async function listVideoInputs() {
  try {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.enumerateDevices !== 'function') return [];
    const all = await navigator.mediaDevices.enumerateDevices();
    return (all || []).filter(d => d && d.kind === 'videoinput');
  } catch (e) { return []; }
}
function pickCameraDevice(devices, facing, pref) {
  const usable = (devices || []).filter(d => d && d.deviceId);
  if (!usable.length) return null;
  const isTele = d => CAM_TELE_RE.test(d.label || '');
  const isUltra = d => CAM_ULTRA_RE.test(d.label || '') && !isTele(d);
  const sameFacing = usable.filter(d => camDeviceFacing(d.label) === facing);
  const pool = sameFacing.length ? sameFacing : usable.filter(d => !camDeviceFacing(d.label));
  if (!pool.length) return null;
  const ultra = pool.find(isUltra) || null;
  const wide = pool.find(d => !isUltra(d) && !isTele(d) && /dual[\s_-]*wide|wide|triple|三摄|三鏡|双广角|双寬|デュアル|广角/i.test(d.label || ''))
            || pool.find(d => !isUltra(d) && !isTele(d)) || null;
  return pref === 'wide' ? wide : (ultra || null);
}
function camVideoConstraints(facing, deviceId) {
  const v = { width: { ideal: 1280 }, height: { ideal: 720 } };
  if (deviceId) v.deviceId = { exact: deviceId };
  else v.facingMode = { ideal: facing };
  return { video: v, audio: false };
}
async function openCameraWithFallback(facing, deviceId) {
  try { return await navigator.mediaDevices.getUserMedia(camVideoConstraints(facing, deviceId)); }
  catch (e) { if (!deviceId) throw e; return null; }
}
async function tuneLens(track) {
  const info = { kind: 'wide', zoom: null, zoomMin: null, zoomMax: null, hasZoom: false, label: (track && track.label) || '' };
  try {
    const caps = (typeof track.getCapabilities === 'function' ? track.getCapabilities() : {}) || {};
    const z = caps.zoom;
    if (z && Number.isFinite(z.min) && Number.isFinite(z.max) && z.max > z.min) {
      info.hasZoom = true; info.zoomMin = z.min; info.zoomMax = z.max;
      let target = P.cam.lensPref === 'wide' ? Math.max(1, z.min) : z.min;
      target = clamp(target, z.min, z.max);
      const cur = (typeof track.getSettings === 'function' ? track.getSettings().zoom : undefined);
      if (cur == null || Math.abs(cur - target) > 1e-3) {
        try { await track.applyConstraints({ advanced: [{ zoom: target }] }); } catch (e) { /* ignore */ }
      }
    }
    const s = (typeof track.getSettings === 'function' ? track.getSettings() : {}) || {};
    if (Number.isFinite(s.zoom)) info.zoom = s.zoom;
  } catch (e) { /* ignore */ }
  const byLabel = CAM_ULTRA_RE.test(info.label) && !CAM_TELE_RE.test(info.label);
  const byZoom = info.hasZoom && info.zoomMin < 1 && info.zoom != null && info.zoom <= info.zoomMin + 1e-3;
  info.kind = (byLabel || byZoom) ? 'ultra' : 'wide';
  return info;
}
function lensText(kind, zoom) {
  if (kind === 'ultra') return (zoom != null && zoom < 1) ? L('초광각 ', '超广角 ') + zoomText(zoom) : L('초광각', '超广角');
  return zoom != null ? L('광각 ', '广角 ') + zoomText(zoom) : L('광각', '广角');
}
function isSelfMirror() { return P.cam.facing !== 'environment'; }

function updateCamFacingUI() {
  const rear = P.cam.facing === 'environment';
  $('panelSelf').classList.toggle('is-rear', rear);
  const b = $('btnCamFlip');
  if (b) b.title = rear ? L('전면 카메라로 전환', '切换到前置摄像头') : L('후면 카메라로 전환', '切换到后置摄像头');
  updateCamLensUI();
}
function updateCamLensUI() {
  const b = $('btnLens');
  const tag = $('camLensTag');
  const maxOn = P.cam.lensPref !== 'wide';
  if (b) {
    b.setAttribute('aria-pressed', maxOn ? 'true' : 'false');
    const lab = $('lensBtnLabel');
    if (lab) lab.textContent = maxOn ? L('초광각 우선', '超广角优先') : L('일반 광각', '普通广角');
    if (P.cam.canUltra === false) {
      b.disabled = true;
      b.title = L('이 카메라(전면 등)는 초광각 렌즈가 없어 기본 광각으로 촬영해요.', '此摄像头(如前置)没有超广角镜头，将使用普通广角拍摄。');
    } else {
      b.disabled = false;
      b.title = L('최대 광각(초광각 0.5×)과 일반 광각(1×) 렌즈를 전환해요.', '在最大广角(超广角 0.5×)与普通广角(1×)镜头之间切换。');
    }
  }
  if (tag) {
    tag.hidden = !(P.cam.on && P.cam.lensLabel);
    tag.textContent = P.cam.lensLabel || '';
  }
}
function syncCamUI() {
  $('selfPlaceholder').hidden = P.cam.on;
  $('camState').textContent = P.cam.on ? L('켜짐', '开启') : L('꺼짐', '关闭');
  $('camState').classList.toggle('on', P.cam.on);
  $('btnCamEnable2').setAttribute('aria-pressed', P.cam.on ? 'true' : 'false');
  $('camBtnLabel').textContent = P.cam.on ? L('카메라 끄기', '关闭摄像头') : L('카메라 켜기', '打开摄像头');
  if (!P.cam.on) resetTrackState();
  updateCamFacingUI();
  updateCamLensUI();
  applyRecModeUI();
  updateTrackOverlay();
  syncTrackUI();
}
function stopCameraStream() {
  if (P.cam.stream) {
    P.cam.stream.getTracks().forEach(t => { try { t.stop(); } catch (e) { /* ignore */ } });
  }
  P.cam.stream = null;
  const v = selfVideo();
  try { v.pause(); } catch (e) { /* ignore */ }
  try { v.srcObject = null; } catch (e) { /* ignore */ }
  P.cam.on = false;
}
function disableCamera() {
  stopCameraStream();
  $('selfPlaceholderText').innerHTML = CAM_PLACEHOLDER_HTML;
  syncCamUI();
}
async function enableCamera(force) {
  if (P.cam.on && !force) return true;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    $('selfPlaceholderText').innerHTML = L('이 브라우저에서는 카메라를 쓸 수 없어요.', '此浏览器无法使用摄像头。');
    syncCamUI();
    return false;
  }
  try {
    const facing = P.cam.facing;
    const devices = await listVideoInputs();
    const cand = pickCameraDevice(devices, facing, P.cam.lensPref);
    let stream = cand ? await openCameraWithFallback(facing, cand.deviceId) : null;
    if (!stream) {
      stream = await navigator.mediaDevices.getUserMedia(camVideoConstraints(facing, null));
      if (!cand) {
        const devs2 = await listVideoInputs();
        const cand2 = pickCameraDevice(devs2, facing, P.cam.lensPref);
        const t0 = stream.getVideoTracks()[0];
        const curId = (t0 && typeof t0.getSettings === 'function' && t0.getSettings().deviceId) || null;
        if (cand2 && cand2.deviceId && cand2.deviceId !== curId) {
          try { stream.getTracks().forEach(t => { try { t.stop(); } catch (e) { /* ignore */ } }); } catch (e) { /* ignore */ }
          const s2 = await openCameraWithFallback(facing, cand2.deviceId);
          if (s2) stream = s2;
          else stream = await navigator.mediaDevices.getUserMedia(camVideoConstraints(facing, null));
        }
      }
    }
    P.cam.stream = stream;
    const v = selfVideo();
    v.srcObject = stream;
    try { await v.play(); } catch (e) { /* ignore */ }
    const track = stream.getVideoTracks()[0];
    if (track) {
      track.addEventListener('ended', () => {
        if (P.cam.stream === stream) { P.cam.stream = null; P.cam.on = false; syncCamUI(); }
      });
      const lens = await tuneLens(track);
      P.cam.lensKind = lens.kind;
      P.cam.zoom = lens.zoom;
      P.cam.zoomMin = lens.zoomMin;
      P.cam.zoomMax = lens.zoomMax;
      P.cam.hasZoom = lens.hasZoom;
      P.cam.lensLabel = lensText(lens.kind, lens.zoom);
      const devNow = await listVideoInputs();
      const hasUltraDev = !!pickCameraDevice(devNow, facing, 'max');
      P.cam.canUltra = !!(hasUltraDev || (lens.hasZoom && lens.zoomMin < 1) || lens.kind === 'ultra');
    }
    P.cam.on = true;
    resetTrackState();
    syncCamUI();
    if (P.track.on) startTrackLoop();
    return true;
  } catch (e) {
    P.cam.on = false;
    $('selfPlaceholderText').innerHTML = (e && (e.name === 'NotAllowedError' || e.name === 'SecurityError'))
      ? L('카메라 권한이 필요해요.<br>브라우저 주소창의 카메라 아이콘에서 허용해 주세요.', '需要摄像头权限。<br>请在浏览器地址栏的摄像头图标中设为允许。')
      : L('카메라를 켤 수 없어요.<br>다른 앱이 카메라를 쓰고 있지 않은지 확인해 주세요.', '无法打开摄像头。<br>请确认没有其他应用占用摄像头。');
    syncCamUI();
    return false;
  }
}
async function flipCamera() {
  if (P.rec.active) return;
  const prev = P.cam.facing;
  const next = prev === 'user' ? 'environment' : 'user';
  const wasOn = P.cam.on;
  P.cam.facing = next;
  updateCamFacingUI();
  resetTrackState();
  if (wasOn) { stopCameraStream(); syncCamUI(); }
  let ok = await enableCamera(true);
  if (ok) {
    const msg = next === 'environment'
      ? L('후면 카메라로 전환했어요.', '已切换到后置摄像头。')
      : L('전면 카메라로 전환했어요.', '已切换到前置摄像头。');
    toast(P.cam.lensKind === 'ultra' ? msg + L(' (초광각 렌즈)', '（超广角镜头）') : msg);
    return;
  }
  if (wasOn) {
    P.cam.facing = prev;
    updateCamFacingUI();
    ok = await enableCamera(true);
    toast(L('이 기기에서는 카메라를 전환할 수 없어 원래 카메라로 되돌렸어요.', '此设备无法切换摄像头，已恢复原摄像头。'), 3200);
  } else {
    toast(L('카메라를 켜지 못했어요.', '未能打开摄像头。'));
  }
}
async function toggleLens() {
  if (P.rec.active) return;
  const prevPref = P.cam.lensPref;
  P.cam.lensPref = prevPref === 'max' ? 'wide' : 'max';
  savePrefs();
  updateCamLensUI();
  if (!P.cam.on) return;
  resetTrackState();
  stopCameraStream(); syncCamUI();
  const ok = await enableCamera(true);
  if (ok) {
    const ultra = P.cam.lensKind === 'ultra';
    if (P.cam.lensPref === 'max' && !ultra && P.cam.canUltra === false) toast(L('이 카메라(전면 등)에는 초광각 렌즈가 없어 기본 광각으로 촬영해요.', '此摄像头(如前置)没有超广角镜头，将使用普通广角拍摄。'), 3200);
    else if (ultra) toast(L('초광각 렌즈로 전환했어요.', '已切换到超广角镜头。'));
    else toast(L('일반 광각으로 전환했어요.', '已切换到普通广角。'));
    return;
  }
  P.cam.lensPref = prevPref;
  savePrefs();
  updateCamLensUI();
  await enableCamera(true);
  toast(L('렌즈를 전환하지 못해 원래 설정으로 되돌렸어요.', '未能切换镜头，已恢复原设置。'), 3200);
}

/* ── 마이크 ── */
function syncMicUI() {
  const btn = $('btnMic');
  btn.setAttribute('aria-pressed', P.micOn ? 'true' : 'false');
  $('micLabel').textContent = P.micOn ? L('마이크 켜짐', '麦克风开启') : L('마이크 꺼짐', '麦克风关闭');
}
async function setMic(on) {
  if (on) {
    if (P.micOn) return true;
    const a = ensureAudio();
    if (!a || !a.dest) { toast(L('이 브라우저에서는 마이크 믹싱을 지원하지 않아요.', '此浏览器不支持麦克风混音。')); syncMicUI(); return false; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { toast(L('마이크를 쓸 수 없는 환경이에요.', '当前环境无法使用麦克风。')); return false; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const src = a.ctx.createMediaStreamSource(stream);
      src.connect(a.micGain);
      a.micStream = stream;
      a.micSrc = src;
      P.micOn = true;
      toast(L('마이크가 켜졌어요. 녹화에 마이크 소리도 함께 담깁니다.', '麦克风已开启，录制时会同时录入麦克风声音。'));
    } catch (e) {
      P.micOn = false;
      toast(L('마이크 권한을 얻지 못했어요.', '未能获得麦克风权限。'));
    }
  } else {
    const a = P.audio;
    if (a && a.micSrc) { try { a.micSrc.disconnect(); } catch (e) { /* ignore */ } a.micSrc = null; }
    if (a && a.micStream) { a.micStream.getTracks().forEach(t => { try { t.stop(); } catch (e) { /* ignore */ } }); a.micStream = null; }
    P.micOn = false;
  }
  syncMicUI();
  return P.micOn;
}

/* ═══════════════════════════════════════════════════════════════
   자동 인물/움직임 중앙 트래킹 (taichi 검증 엔진 · 100% 로컬 JS)
   ═══════════════════════════════════════════════════════════════ */
const TRACK_ZOOM_ULTRA = 1.85;
const TRACK_ZOOM_WIDE = 1.5;
const TRACK_HOME = { x: 0.5, y: 0.46 };
function trackZoom() {
  const ultra = P.cam.lensKind === 'ultra' || (P.cam.zoom != null && P.cam.zoom <= 0.7);
  return ultra ? TRACK_ZOOM_ULTRA : TRACK_ZOOM_WIDE;
}
const TRACK_AW_MAX = 96;

function resetTrackState() {
  const T = P.track;
  T.cx = TRACK_HOME.x; T.cy = TRACK_HOME.y;
  T.rawX = TRACK_HOME.x; T.rawY = TRACK_HOME.y;
  T.conf = 0; T.lowFrames = 0; T.last = 0;
  T.prev = null; T.bg = null; T.fgFrames = null; T.bgReady = false;
  T.tone = null;
}
function isSkinTone(r, g, b) {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  if (y < 45) return false;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return cb >= 77 && cb <= 127 && cr >= 133 && cr <= 177;
}
function analyzeTrackFrame() {
  const v = selfVideo();
  const vw = v.videoWidth || 0, vh = v.videoHeight || 0;
  if (!vw || !vh || v.readyState < 2) return;
  const T = P.track;
  const s = TRACK_AW_MAX / Math.max(vw, vh);
  const aw = Math.max(24, Math.round(vw * s));
  const ah = Math.max(24, Math.round(vh * s));
  if (!T.canvas) {
    T.canvas = document.createElement('canvas');
    T.ctx = T.canvas.getContext('2d', { willReadFrequently: true });
  }
  if (T.canvas.width !== aw || T.canvas.height !== ah) {
    T.canvas.width = aw; T.canvas.height = ah;
    T.prev = null; T.bg = null; T.bgReady = false;
  }
  const c = T.ctx;
  c.drawImage(v, 0, 0, aw, ah);
  const data = c.getImageData(0, 0, aw, ah).data;
  const n = aw * ah;
  if (!T.prev || T.prev.length !== n) { T.prev = new Float32Array(n); T.bg = new Float32Array(n); T.fgFrames = new Uint16Array(n); }
  const prev = T.prev, bg = T.bg, fgFrames = T.fgFrames;
  if (!T.bgReady) {
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      const lum = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
      prev[i] = lum; bg[i] = lum;
    }
    T.bgReady = true;
    return;
  }
  const m = 2;
  let sumW = 0, sumX = 0, sumY = 0;
  let toneW = 0, toneR = 0, toneG = 0, toneB = 0;
  for (let y = m; y < ah - m; y++) {
    const ny = (y + 0.5) / ah;
    for (let x = m; x < aw - m; x++) {
      const i = y * aw + x;
      const p = i * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      const dPrev = Math.abs(lum - prev[i]);
      const dBg = Math.abs(lum - bg[i]);
      // 배경 모델: 평소 배경은 빠르게 적응, 대상이 덮고 있는 동안에는 거의 얼려 둔다.
      // 0.4초 이상 같은 자리에 멈춘 전경은 배경으로 흡수하되(잔상 제거), 피부·옷 색 모델과 비슷한 픽셀은 남겨 둔다.
      if (dPrev < 8) {
        if (dBg <= 20) { bg[i] += (lum - bg[i]) * 0.06; if (fgFrames[i]) fgFrames[i] = 0; }
        else {
          if (fgFrames[i] < 65000) fgFrames[i]++;
          if (fgFrames[i] > 12) {
            let keep = isSkinTone(r, g, b);
            if (!keep && T.tone) {
              keep = Math.abs(r - T.tone.r) + Math.abs(g - T.tone.g) + Math.abs(b - T.tone.b) < 96;
            }
            if (!keep) bg[i] += (lum - bg[i]) * 0.08;
          }
        }
      } else {
        fgFrames[i] = 0;
      }
      prev[i] = lum;
      let mot = (dPrev - 9) / 34;
      if (mot <= 0) mot = 0; else if (mot > 1) mot = 1;
      let fg = (dBg - 16) / 44;
      if (fg <= 0) fg = 0; else if (fg > 1) fg = 1;
      if (mot <= 0 && fg <= 0) continue;
      let w = (mot > fg ? mot : fg) + 0.35 * (mot < fg ? mot : fg);
      if (isSkinTone(r, g, b)) w *= 1.65;
      const bx = Math.min(x + 0.5, aw - x - 0.5) / aw;
      const by = Math.min(y + 0.5, ah - y - 0.5) / ah;
      const edge = Math.min(1, Math.min(bx, by) * 6 + 0.25);
      w *= edge;
      sumW += w; sumX += ((x + 0.5) / aw) * w; sumY += ny * w;
      if (w >= 0.35) { toneW += w; toneR += r * w; toneG += g * w; toneB += b * w; }
    }
  }
  if (toneW >= 15) {
    const tr = toneR / toneW, tg = toneG / toneW, tb = toneB / toneW;
    if (!T.tone) T.tone = { r: tr, g: tg, b: tb };
    else { T.tone.r += (tr - T.tone.r) * 0.08; T.tone.g += (tg - T.tone.g) * 0.08; T.tone.b += (tb - T.tone.b) * 0.08; }
  }
  const cov = sumW / n;
  T.conf = cov;
  if (cov >= 0.004 && sumW > 0) {
    T.lowFrames = 0;
    const rx = clamp(sumX / sumW, 0.03, 0.97);
    const ry = clamp(sumY / sumW, 0.03, 0.97);
    T.rawX = rx; T.rawY = ry;
    const dx = rx - T.cx, dy = ry - T.cy;
    const dist = Math.hypot(dx, dy);
    if (dist > 0.012) {
      const alpha = dist > 0.28 ? 0.055 : 0.11;
      T.cx = clamp(T.cx + dx * alpha, 0, 1);
      T.cy = clamp(T.cy + dy * alpha, 0, 1);
    }
  } else {
    T.lowFrames++;
    if (T.lowFrames > 45) {
      T.cx += (TRACK_HOME.x - T.cx) * 0.012;
      T.cy += (TRACK_HOME.y - T.cy) * 0.012;
    }
  }
}
function startTrackLoop() {
  if (P.track.rafId) return;
  const step = t => {
    if (!P.track.on || !P.cam.on) { P.track.rafId = 0; updateTrackOverlay(); return; }
    if (!P.track.last || t - P.track.last >= 30) {
      P.track.last = t;
      try { analyzeTrackFrame(); } catch (e) { /* ignore */ }
    }
    updateTrackOverlay();
    P.track.rafId = requestAnimationFrame(step);
  };
  P.track.rafId = requestAnimationFrame(step);
}
function stopTrackLoop() {
  if (P.track.rafId) { cancelAnimationFrame(P.track.rafId); P.track.rafId = 0; }
}
function syncTrackUI() {
  const b = $('btnTrack');
  if (!b) return;
  b.setAttribute('aria-pressed', P.track.on ? 'true' : 'false');
  $('trackState').textContent = P.track.on ? L('켜짐', '开启') : L('꺼짐', '关闭');
  $('panelSelf').classList.toggle('tracking', P.track.on);
  $('trackChip').hidden = !(P.track.on && P.cam.on);
}
function setTrack(on, opts) {
  P.track.on = !!on;
  resetTrackState();
  if (P.track.on && P.cam.on) startTrackLoop();
  else if (!P.track.on) stopTrackLoop();
  syncTrackUI();
  updateTrackOverlay();
  applyRecModeUI();
  savePrefs();
  if (!opts || !opts.silent) {
    toast(P.track.on
      ? L('자동 트래킹을 켰어요. 움직이는 나를 따라 화면이 부드럽게 중앙을 유지해요.', '已开启自动跟踪。画面会平滑跟随移动的你并保持居中。')
      : L('자동 트래킹을 껐어요.', '已关闭自动跟踪。'));
  }
}
function coverSlackX(vw, vh, aspect) {
  if (!vw || !vh) return 0;
  const baseW = (vw / vh > aspect) ? vh * aspect : vw;
  return Math.max(0, (vw - baseW) / vw);
}
function trackZoomFor(vw, vh, aspect) {
  const z = trackZoom();
  return 1 + (z - 1) * (1 - coverSlackX(vw, vh, aspect));
}
function selfCropRect(vw, vh, aspect) {
  if (P.track.on) return getTrackCrop(vw, vh, aspect, P.track.cx, P.track.cy, trackZoomFor(vw, vh, aspect));
  return getTrackCrop(vw, vh, aspect, TRACK_HOME.x, TRACK_HOME.y, 1);
}
function updateTrackOverlay() {
  const cv = $('trackOverlay');
  if (!cv) return;
  const panel = $('panelSelf');
  const v = selfVideo();
  const camReady = !!(P.cam.on && v.videoWidth && v.videoHeight);
  const cropNow = camReady ? selfCropRect(v.videoWidth, v.videoHeight, selfPanelAspect()) : null;
  const frameSmaller = !!cropNow && (cropNow.w < v.videoWidth - 1 || cropNow.h < v.videoHeight - 1);
  const show = !!(camReady && (P.track.on || frameSmaller));
  cv.hidden = !show;
  $('trackChip').hidden = !(P.track.on && camReady);
  if (!show) {
    if (cv._drawn) {
      try { cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); } catch (e) { /* ignore */ }
      cv._drawn = false;
    }
    return;
  }
  const pw = panel.clientWidth, ph = panel.clientHeight;
  if (pw < 2 || ph < 2) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cw = Math.round(pw * dpr), ch = Math.round(ph * dpr);
  if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, pw, ph);
  const vw = v.videoWidth, vh = v.videoHeight;
  const aspect = selfPanelAspect();
  const crop = selfCropRect(vw, vh, aspect);
  const sc = Math.min(pw / vw, ph / vh);
  const dw = vw * sc, dh = vh * sc, dx = (pw - dw) / 2, dy = (ph - dh) / 2;
  const mirror = isSelfMirror();
  const mx = u => dx + (mirror ? (1 - u) : u) * dw;
  const xA = mx(crop.x / vw), xB = mx((crop.x + crop.w) / vw);
  const rx0 = Math.min(xA, xB), rx1 = Math.max(xA, xB);
  const ry0 = dy + (crop.y / vh) * dh, ry1 = dy + ((crop.y + crop.h) / vh) * dh;
  g.fillStyle = 'rgba(5,7,14,.55)';
  g.fillRect(0, 0, pw, ry0);
  g.fillRect(0, ry1, pw, ph - ry1);
  g.fillRect(0, ry0, rx0, ry1 - ry0);
  g.fillRect(rx1, ry0, pw - rx1, ry1 - ry0);
  const fw = rx1 - rx0, fh = ry1 - ry0;
  g.save();
  g.strokeStyle = 'rgba(95,230,251,.92)';
  g.lineWidth = 1.5;
  g.setLineDash([7, 5]);
  g.strokeRect(rx0 + 0.75, ry0 + 0.75, Math.max(0, fw - 1.5), Math.max(0, fh - 1.5));
  g.setLineDash([]);
  g.lineWidth = 2.4;
  const k = Math.min(18, fw * 0.22, fh * 0.22);
  g.beginPath();
  g.moveTo(rx0, ry0 + k); g.lineTo(rx0, ry0); g.lineTo(rx0 + k, ry0);
  g.moveTo(rx1 - k, ry0); g.lineTo(rx1, ry0); g.lineTo(rx1, ry0 + k);
  g.moveTo(rx0, ry1 - k); g.lineTo(rx0, ry1); g.lineTo(rx0 + k, ry1);
  g.moveTo(rx1 - k, ry1); g.lineTo(rx1, ry1); g.lineTo(rx1, ry1 - k);
  g.stroke();
  g.restore();
  if (P.track.on) {
    const tx = mx(P.track.cx), ty = dy + P.track.cy * dh;
    const pulse = 1 + 0.16 * Math.sin(performance.now() / 260);
    g.save();
    g.strokeStyle = 'rgba(255,255,255,.92)';
    g.lineWidth = 1.6;
    g.beginPath(); g.arc(tx, ty, 11 * pulse, 0, Math.PI * 2); g.stroke();
    g.beginPath();
    g.moveTo(tx - 17, ty); g.lineTo(tx - 7, ty);
    g.moveTo(tx + 7, ty); g.lineTo(tx + 17, ty);
    g.moveTo(tx, ty - 17); g.lineTo(tx, ty - 7);
    g.moveTo(tx, ty + 7); g.lineTo(tx, ty + 17);
    g.stroke();
    g.fillStyle = '#7ff0ff';
    g.beginPath(); g.arc(tx, ty, 3.4, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  cv._drawn = true;
}

/* ═══════════════════════════════════════════════════════════════
   녹화 (Canvas 2D + MediaRecorder)
   ═══════════════════════════════════════════════════════════════ */
function roundRectHelper(g, x, y, w, h, r) {
  if (typeof g.roundRect === 'function') { g.beginPath(); g.roundRect(x, y, w, h, r); }
  else roundRectPath(g, x, y, w, h, r);
}
function drawCover(g, el, x, y, w, h, flip) {
  const vw = el.videoWidth || el.width || 0;
  const vh = el.videoHeight || el.height || 0;
  if (!vw || !vh) return;
  const s = Math.max(w / vw, h / vh);
  const dw = vw * s, dh = vh * s;
  g.save();
  if (flip) {
    g.translate(x + w, y);
    g.scale(-1, 1);
    g.drawImage(el, (w - dw) / 2, (h - dh) / 2, dw, dh);
  } else {
    g.drawImage(el, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  }
  g.restore();
}
function getTrackCrop(vw, vh, aspect, cx, cy, zoom) {
  let cw, ch;
  if (vw / vh > aspect) { ch = vh; cw = vh * aspect; }
  else { cw = vw; ch = vw / aspect; }
  const z = zoom && zoom > 1 ? zoom : 1;
  cw /= z; ch /= z;
  const tx = clamp(cx, 0, 1) * vw, ty = clamp(cy, 0, 1) * vh;
  return { x: clamp(tx - cw / 2, 0, vw - cw), y: clamp(ty - ch / 2, 0, vh - ch), w: cw, h: ch };
}
/* iOS Safari는 ctx.filter='blur()'를 지원하지 않아서, 클리핑 + 단색 패딩만으로 그린다 (taichi 76234c1) */
function drawCropRect(g, el, x, y, w, h, flip, c) {
  if (!c) return false;
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  if (flip) {
    g.translate(x + w, y);
    g.scale(-1, 1);
    g.drawImage(el, c.x, c.y, c.w, c.h, 0, 0, w, h);
  } else {
    g.drawImage(el, c.x, c.y, c.w, c.h, x, y, w, h);
  }
  g.restore();
  return true;
}
function drawPanelVideo(g, el, x, y, w, h, flip) {
  const vw = el.videoWidth || el.width || 0;
  const vh = el.videoHeight || el.height || 0;
  if (!vw || !vh) return false;
  const s = Math.min(w / vw, h / vh);
  const dw = vw * s, dh = vh * s;
  const dx = (w - dw) / 2, dy = (h - dh) / 2;
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  if (flip) {
    g.translate(x + w, y);
    g.scale(-1, 1);
    g.drawImage(el, dx, dy, dw, dh);
  } else {
    g.drawImage(el, x + dx, y + dy, dw, dh);
  }
  g.restore();
  return true;
}
function drawPanelPlaceholder(g, x, y, w, h, text) {
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.fillStyle = '#8991ad';
  g.font = '600 26px -apple-system, "Apple SD Gothic Neo", "PingFang SC", sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, x + w / 2, y + h / 2);
  g.restore();
}
function drawDemoPanel(g, x, y, w, h) {
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.fillStyle = '#0a0b14'; g.fillRect(x, y, w, h);
  const v = demoVideo();
  const drawn = P.type === 'custom' && v.readyState >= 2 && v.videoWidth && drawPanelVideo(g, v, x, y, w, h, P.mirror);
  if (!drawn) drawPanelPlaceholder(g, x, y, w, h, L('영상', '视频'));
  g.restore();
}
function drawSelfPanel(g, x, y, w, h) {
  g.save();
  g.beginPath(); g.rect(x, y, w, h); g.clip();
  g.fillStyle = '#0c0e19'; g.fillRect(x, y, w, h);
  const v = selfVideo();
  let drawn = false;
  if (P.cam.on && v.readyState >= 2 && v.videoWidth && v.videoHeight) {
    const vw = v.videoWidth, vh = v.videoHeight;
    // 카메라 화면은 넓게 두고, 녹화 비율(w/h)에 맞는 cover 크롭 창만 패널에 꽉 차게 담는다 (Center Stage 스타일 패닝).
    const crop = selfCropRect(vw, vh, w / h);
    drawn = drawCropRect(g, v, x, y, w, h, isSelfMirror(), crop);
  }
  if (!drawn) drawPanelPlaceholder(g, x, y, w, h, L('카메라 꺼짐', '摄像头关闭'));
  g.restore();
}
function drawRecordFrame(g, W, H) {
  const snap = P.rec.sourceSnapshot || { type: P.type };
  const selfOnly = P.rec.mode === 'self' || snap.type === 'youtube' || snap.type === 'bilibili';
  g.save();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 1;
  g.globalCompositeOperation = 'source-over';
  g.fillStyle = '#0a0b14';
  g.fillRect(0, 0, W, H);
  g.restore();
  if (selfOnly) {
    drawSelfPanel(g, 0, 0, W, H);
    return;
  }
  const stack = P.split === 'stack';
  const halfW = stack ? W : W / 2;
  const halfH = stack ? H / 2 : H;
  let demoRect, selfRect;
  if (P.swap) {
    selfRect = { x: 0, y: 0, w: halfW, h: halfH };
    demoRect = stack ? { x: 0, y: halfH, w: W, h: halfH } : { x: halfW, y: 0, w: halfW, h: H };
  } else {
    demoRect = { x: 0, y: 0, w: halfW, h: halfH };
    selfRect = stack ? { x: 0, y: halfH, w: W, h: halfH } : { x: halfW, y: 0, w: halfW, h: H };
  }
  drawDemoPanel(g, demoRect.x, demoRect.y, demoRect.w, demoRect.h);
  drawSelfPanel(g, selfRect.x, selfRect.y, selfRect.w, selfRect.h);
  g.save();
  g.strokeStyle = 'rgba(255,255,255,.34)';
  g.lineWidth = 4;
  g.beginPath();
  if (stack) { g.moveTo(0, H / 2); g.lineTo(W, H / 2); } else { g.moveTo(W / 2, 0); g.lineTo(W / 2, H); }
  g.stroke();
  g.restore();
}

function lockPractice(locked) {
  document.querySelectorAll('#btnSplitOrient, #btnSwap, #btnDemoMirror, #btnRestart, #speedSeg button, #btnSetA, #btnSetB, #btnAbToggle, #btnAbClear, #btnCamEnable2, #recModeSeg button, #btnTrack, #btnCamFlip, #btnLens, #btnUpload, #btnPasteLink, #btnPickFromFeed').forEach(el => { el.disabled = locked; });
  if (!locked) { updateCamLensUI(); applyRecModeUI(); }
}
function syncRecordUI() {
  const active = P.rec.active;
  $('btnRecord').hidden = active;
  $('btnStop').hidden = !active;
  $('btnRecord').classList.toggle('recording', active);
  $('recPill').hidden = !active;
  lockPractice(active);
  if (!active) applyRecModeUI();
}

async function runCountdown() {
  const cd = $('countdown'), num = $('countNum');
  cd.hidden = false;
  for (let n = 3; n >= 1; n--) {
    num.textContent = String(n);
    num.style.animation = 'none';
    void num.offsetWidth;
    num.style.animation = '';
    beep(n === 1 ? 880 : 660, 0.12);
    await new Promise(r => setTimeout(r, 900));
  }
  beep(1040, 0.2);
  cd.hidden = true;
}

async function onRecordClick() {
  if (P.rec.active) return;
  ensureAudio();
  const ok = await enableCamera();
  if (!ok) { toast(L('녹화하려면 카메라 권한이 필요해요.', '录制需要摄像头权限。')); return; }
  if (isEmbedMode() && !P.micOn) {
    await setMic(true);
    if (!P.micOn) toast(L('마이크 없이 녹화돼요. 소리는 나중에 따로 녹음하거나 마이크를 켜 주세요.', '未开麦克风录制。可以在录制前打开麦克风收音。'), 3600);
  }
  demoPause();
  if (P.countdown) await runCountdown();
  startRecording();
}

function startRecording() {
  if (typeof MediaRecorder === 'undefined' || !HTMLCanvasElement.prototype.captureStream) {
    toast(L('이 브라우저는 화면 녹화를 지원하지 않아요. 최신 Chrome · Safari를 써 주세요.', '此浏览器不支持画面录制，请使用最新版 Chrome · Safari。'), 3600);
    return;
  }
  const isEmbed = isEmbedMode();
  const recMode = (isEmbed || P.recMode !== 'split') ? 'self' : 'split';
  if (recMode === 'split') {
    // 2분할: 분할 방향에 맞춰 세로(720×1280)/가로(1280×720) 캔버스
  }
  const { W, H } = computeRecSize(recMode);
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  P.rec.canvas = canvas;
  P.rec.W = W; P.rec.H = H;
  P.rec.mode = recMode;
  P.rec.trackOn = P.track.on;
  if (P.track.on) startTrackLoop();

  let canvasStream;
  try { canvasStream = canvas.captureStream(30); }
  catch (e) { toast(L('이 브라우저는 화면 녹화를 지원하지 않아요.', '此浏览器不支持画面录制。')); return; }
  const tracks = [...canvasStream.getVideoTracks()];
  if (P.audio.dest) tracks.push(...P.audio.dest.stream.getAudioTracks());
  if (!P.audio.dest && !isEmbed && typeof demoVideo().captureStream === 'function') {
    try {
      const cs = demoVideo().captureStream();
      if (cs.getAudioTracks().length) tracks.push(...cs.getAudioTracks());
    } catch (e) { /* ignore */ }
  }
  const stream = new MediaStream(tracks);
  const { mime, ext } = pickRecorderMime();
  let rec;
  try {
    const opts = { videoBitsPerSecond: 4500000, audioBitsPerSecond: 128000 };
    if (mime) opts.mimeType = mime;
    rec = new MediaRecorder(stream, opts);
  } catch (e) {
    toast(L('녹화를 시작할 수 없어요: ', '无法开始录制：') + (e && e.message ? e.message : e));
    return;
  }
  P.rec.recorder = rec;
  P.rec.chunks = [];
  P.rec.mime = rec.mimeType || mime || '';
  P.rec.ext = extFromMime(P.rec.mime) || ext;
  P.rec.sourceSnapshot = { type: P.type, title: P.meta && P.meta.title, recMode, trackOn: P.track.on, W, H };
  rec.ondataavailable = e => { if (e.data && e.data.size) P.rec.chunks.push(e.data); };
  rec.onstop = () => finalizeRecording();
  rec.onerror = e => { console.warn('recorder error', e); toast(L('녹화 중 오류가 생겼어요.', '录制过程中发生错误。')); };

  P.rec.active = true;
  P.rec.startTs = performance.now();
  rec.start(250);

  const draw = () => {
    if (!P.rec.active) return;
    try { drawRecordFrame(g, P.rec.W, P.rec.H); } catch (e) { /* ignore */ }
    P.rec.drawId = requestAnimationFrame(draw);
  };
  P.rec.drawId = requestAnimationFrame(draw);

  $('recTime').textContent = '00:00';
  P.rec.timer = setInterval(() => {
    const s = (performance.now() - P.rec.startTs) / 1000;
    $('recTime').textContent = pad2(Math.floor(s / 60)) + ':' + pad2(Math.floor(s % 60));
  }, 250);
  syncRecordUI();
  if (!isBiliMode()) toggleDemoPlay(true);
}

function stopRecording() {
  if (!P.rec.active) return;
  const rec = P.rec.recorder;
  demoPause();
  if (rec && rec.state !== 'inactive') {
    try { rec.stop(); } catch (e) { finalizeRecording(); }
  } else {
    finalizeRecording();
  }
}

function finalizeRecording() {
  if (!P.rec.active) return;
  P.rec.active = false;
  clearInterval(P.rec.timer);
  cancelAnimationFrame(P.rec.drawId);
  const elapsed = Math.max(0.5, (performance.now() - P.rec.startTs) / 1000);
  syncRecordUI();
  const blob = new Blob(P.rec.chunks, { type: P.rec.mime || 'video/webm' });
  if (!blob.size) { toast(L('녹화된 영상이 비어 있어요.', '录制的视频为空。')); return; }
  const ext = P.rec.ext || extFromMime(P.rec.mime) || 'webm';
  const name = `${L('KPOP_댄스', 'KPOP_舞蹈')}_${todayStamp()}.${ext}`;
  let thumb = '';
  try { if (P.rec.canvas) thumb = P.rec.canvas.toDataURL('image/jpeg', 0.55); } catch (e) { /* ignore */ }
  const item = {
    blob, name, ext, mime: P.rec.mime, duration: elapsed, createdAt: Date.now(),
    label: (P.rec.sourceSnapshot && P.rec.sourceSnapshot.title) || (P.meta && P.meta.title) || '',
    thumb, url: URL.createObjectURL(blob)
  };
  P.clips.unshift(item);
  if (P.clips.length > 10) P.clips.length = 10;
  showResult(item);
  renderSaved();
  toast(L('녹화 완료! 사진첩에 저장하거나 파일로 내려받아 보세요.', '录制完成！可以保存到相册或下载文件。'));
}

function todayStamp() {
  const n = new Date();
  return `${n.getFullYear()}${pad2(n.getMonth() + 1)}${pad2(n.getDate())}`;
}

function canShareFile(file) {
  try { return !!(file && navigator.canShare && navigator.share && navigator.canShare({ files: [file] })); }
  catch (e) { return false; }
}
function triggerDownload(url, filename) {
  try {
    const tmpA = document.createElement('a');
    tmpA.href = url; tmpA.download = filename; tmpA.style.display = 'none';
    document.body.appendChild(tmpA); tmpA.click(); tmpA.remove();
  } catch (e) { /* ignore */ }
}
function shareClip(item) {
  if (!item) return;
  const file = item.file || (() => { try { return new File([item.blob], item.name, { type: item.blob.type || 'video/webm' }); } catch (e) { return null; } })();
  if (!file) { triggerDownload(item.url, item.name); return; }
  item.file = file;
  let can = false;
  try { can = !!(navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) { can = false; }
  if (!can) {
    triggerDownload(item.url, item.name);
    toast(L('이 브라우저는 공유를 지원하지 않아 파일로 다운로드했어요.', '此浏览器不支持分享，已改为下载文件。'), 3600);
    return;
  }
  navigator.share({ files: [file], title: L('K-POP 댄스 연습', 'K-POP 舞蹈练习') })
    .then(() => toast(L('사진첩 저장이 완료됐어요!', '已保存到相册！'), 3600))
    .catch(err => {
      if (err && err.name === 'AbortError') return;
      if (err && err.name === 'NotAllowedError') {
        toast(L('공유 창을 열 수 없어요. ‘💾 파일로 다운로드’를 눌러 주세요.', '无法打开分享面板。请点击“💾 下载文件”。'), 4000);
        return;
      }
      triggerDownload(item.url, item.name);
      toast(L('공유를 열지 못해 파일로 다운로드했어요.', '未能打开分享，已改为下载文件。'), 3600);
    });
}

function showResult(item) {
  P.lastClip = item;
  const v = $('resultVideo');
  v.src = item.url;
  $('resultName').textContent = `${item.name} · ${(item.blob.size / 1048576).toFixed(1)}MB · ${fmtFine(item.duration)}`;
  let file = null;
  try { file = new File([item.blob], item.name, { type: item.blob.type || 'video/webm' }); } catch (e) { file = null; }
  item.file = file;
  const shareReady = canShareFile(file);
  $('btnShare').hidden = !shareReady;
  const dl = $('btnDownload');
  dl.href = item.url; dl.download = item.name;
  dl.classList.toggle('primary', !shareReady);
  dl.classList.toggle('ghost', shareReady);
  $('resultTip').textContent = shareReady
    ? L('사진첩에 저장을 누르면 공유 창이 열려요. 공유 창에서 ‘비디오 저장’을 누르면 사진첩에 저장됩니다.', '点击“保存到相册”会打开分享面板，选择“存储视频”即可保存到相册。')
    : L('저장 버튼이 열리지 않으면 영상을 길게 눌러 ‘비디오 저장’을 선택하세요.', '如果没有弹出保存按钮，请长按视频并选择“存储视频”。');
  $('resultModal').hidden = false;
  try { v.currentTime = 0; } catch (e) { /* ignore */ }
}
function hideResult() {
  $('resultModal').hidden = true;
  try { $('resultVideo').pause(); } catch (e) { /* ignore */ }
}

/* ═══════════════════════════════════════════════════════════════
   링크 붙여넣기
   ═══════════════════════════════════════════════════════════════ */
function openPasteModal() {
  $('pasteError').hidden = true;
  $('pasteInput').value = '';
  $('pasteModal').hidden = false;
  setTimeout(() => { try { $('pasteInput').focus(); } catch (e) { /* ignore */ } }, 60);
}
function closePasteModal() { $('pasteModal').hidden = true; }
function reapPasteError(msg) {
  const el = $('pasteError');
  el.textContent = msg;
  el.hidden = false;
}
async function fetchYouTubeOEmbed(id) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    const res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent('https://www.youtube.com/watch?v=' + id)}&format=json`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const j = await res.json();
    if (j && j.title) {
      return { title: j.title, channel: j.author_name || '', thumb: j.thumbnail_url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg` };
    }
  } catch (e) { /* CORS/네트워크 실패 → 기본 정보로 */ }
  return null;
}

async function submitPaste() {
  const raw = $('pasteInput').value.trim();
  if (!raw) { reapPasteError(L('링크를 붙여넣어 주세요.', '请粘贴链接。')); return; }
  if (PLATFORM.key === 'youtube') {
    if (parseBilibili(raw)) {
      reapPasteError(L('지금은 한국어(YouTube) 모드예요. Bilibili 링크는 우측 상단 中文 버전에서 열 수 있어요.', '当前是韩语(YouTube)模式。Bilibili 链接请在右上角切换 中文 版本后打开。'));
      return;
    }
    const id = parseYouTubeId(raw);
    if (!id) {
      reapPasteError(L('YouTube 주소에서 영상 ID를 찾지 못했어요. youtu.be/… 또는 youtube.com/watch?v=… 전체 주소를 넣어 주세요.', '未从链接中找到 YouTube 视频 ID。请粘贴 youtu.be/… 或 youtube.com/watch?v=… 的完整地址。'));
      return;
    }
    const meta = await fetchYouTubeOEmbed(id);
    const link = {
      key: 'youtube:' + id, platform: 'youtube', vid: id,
      url: `https://www.youtube.com/watch?v=${id}`,
      title: (meta && meta.title) || ('YouTube · ' + id),
      channel: (meta && meta.channel) || L('붙여넣은 링크', '粘贴的链接'),
      thumb: (meta && meta.thumb) || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      added: Date.now()
    };
    P.links = [link, ...P.links.filter(x => !(x.platform === 'youtube' && x.vid === id))].slice(0, 20);
    lsSet('kpop.links', P.links);
    closePasteModal();
    openItem(link);
    toast(L('링크를 불러왔어요. 보관함의 ‘내 링크’에도 저장했어요.', '已载入链接，也存进了收藏夹的“我的链接”。'));
  } else {
    if (parseYouTubeId(raw) && !/bilibili/i.test(raw)) {
      reapPasteError(L('지금은 중국어(Bilibili) 모드예요. YouTube 링크는 한국어 버전에서 열 수 있어요.', '当前是中文(Bilibili)模式。YouTube 链接请在韩语版本中打开。'));
      return;
    }
    const bili = parseBilibili(raw);
    if (!bili) {
      reapPasteError(L('Bilibili 주소에서 BV 번호를 찾지 못했어요. bilibili.com/video/BV… 또는 BV… 12자 주소를 넣어 주세요.', '未从链接中找到 BV 号。请粘贴 bilibili.com/video/BV… 或 12 位 BV 号。'));
      return;
    }
    if (bili.short) {
      reapPasteError(L('b23.tv 단축 링크는 여기서 펼칠 수 없어요. 브라우저에서 연 뒤 주소창의 bilibili.com/video/BV… 전체 주소를 복사해 붙여넣어 주세요.', 'b23.tv 短链无法在此展开。请在浏览器中打开后，复制地址栏里 bilibili.com/video/BV… 的完整地址粘贴到这里。'));
      return;
    }
    const link = {
      key: 'bilibili:' + bili.bvid, platform: 'bilibili', vid: bili.bvid,
      url: `https://www.bilibili.com/video/${bili.bvid}/` + (bili.page > 1 ? `?p=${bili.page}` : ''),
      title: 'Bilibili · ' + bili.bvid + (bili.page > 1 ? ' P' + bili.page : ''),
      channel: L('붙여넣은 링크', '粘贴的链接'),
      thumb: '', added: Date.now(), page: bili.page
    };
    P.links = [link, ...P.links.filter(x => !(x.platform === 'bilibili' && x.vid === bili.bvid))].slice(0, 20);
    lsSet('kpop.links', P.links);
    closePasteModal();
    openItem(link);
    toast(L('링크를 불러왔어요. 보관함의 ‘내 링크’에도 저장했어요.', '已载入链接，也存进了收藏夹的“我的链接”。'));
  }
}

/* ═══════════════════════════════════════════════════════════════
   보관함 렌더
   ═══════════════════════════════════════════════════════════════ */
function thumbHTML(v, dur) {
  const d = dur ? `<span class="si-dur">${esc(fmtClock(dur))}</span>` : '';
  if (v.thumb) return `<div class="si-thumb"><img src="${esc(v.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">${d}</div>`;
  return `<div class="si-thumb" style="display:grid;place-items:center;color:#8c95b3"><svg class="ic" style="width:26px;height:26px"><use href="#i-${v.platform === 'bilibili' ? 'bilibili' : (v.platform === 'youtube' ? 'youtube' : 'film')}"/></svg>${d}</div>`;
}

function renderSaved() {
  // 통계
  const nFav = P.favs.length, nRec = P.recent.length, nLink = P.links.length, nClip = P.clips.length;
  $('statFav').textContent = String(nFav);
  $('statRecent').textContent = String(nRec);
  $('statLinks').textContent = String(nLink);
  $('statRecs').textContent = String(nClip);
  $('favCount').textContent = nFav ? L(`${nFav}개`, `${nFav} 个`) : '';
  $('recentCount').textContent = nRec ? L(`${nRec}개`, `${nRec} 个`) : '';
  $('linkCount').textContent = nLink ? L(`${nLink}개`, `${nLink} 个`) : '';
  $('recCount').textContent = nClip ? L(`${nClip}개`, `${nClip} 个`) : '';

  // 즐겨찾기
  $('favEmpty').hidden = nFav > 0;
  $('favList').innerHTML = P.favs.map(f => `
    <div class="saved-item" data-key="${esc(f.key)}">
      ${thumbHTML(f, f.duration)}
      <div class="si-body">
        <p class="si-title">${esc(f.title)}</p>
        <span class="si-sub"><b>${esc(CATEGORY_LABEL[f.category] || '')}</b>${f.channel ? ' · ' + esc(f.channel) : ''}</span>
      </div>
      <div class="si-actions">
        <button class="btn primary sm" type="button" data-act="play" data-key="${esc(f.key)}"><svg class="ic"><use href="#i-play"/></svg>${esc(L('연습', '练习'))}</button>
        <button class="icon-btn" type="button" data-act="unfav" data-key="${esc(f.key)}" aria-label="${esc(L('즐겨찾기 해제', '取消收藏'))}" title="${esc(L('즐겨찾기 해제', '取消收藏'))}"><svg class="ic"><use href="#i-trash"/></svg></button>
      </div>
    </div>`).join('');

  // 최근 연습
  $('recentEmpty').hidden = nRec > 0;
  $('recentList').innerHTML = P.recent.map(r => `
    <div class="saved-item" data-key="${esc(r.key)}">
      ${thumbHTML(r, r.duration)}
      <div class="si-body">
        <p class="si-title">${esc(r.title)}</p>
        <span class="si-sub">${esc(fmtWhen(r.ts))} · <b>${esc(CATEGORY_LABEL[r.category] || (r.platform === 'local' ? L('내 영상', '我的视频') : ''))}</b>${r.channel ? ' · ' + esc(r.channel) : ''}</span>
      </div>
      <div class="si-actions">
        <button class="btn ghost sm" type="button" data-act="play" data-key="${esc(r.key)}"><svg class="ic"><use href="#i-play"/></svg>${esc(L('다시 연습', '再练'))}</button>
      </div>
    </div>`).join('');

  // 내 링크
  $('linkEmpty').hidden = nLink > 0;
  $('linkList').innerHTML = P.links.map(l => `
    <div class="saved-item" data-key="${esc(l.key || (l.platform + ':' + l.vid))}">
      ${thumbHTML(l, 0)}
      <div class="si-body">
        <p class="si-title">${esc(l.title)}</p>
        <span class="si-sub"><b>${l.platform === 'bilibili' ? 'Bilibili' : 'YouTube'}</b> · ${esc(L('붙여넣은 링크', '粘贴的链接'))} · ${esc(fmtWhen(l.added))}</span>
      </div>
      <div class="si-actions">
        <button class="btn primary sm" type="button" data-act="playlink" data-idx="${P.links.indexOf(l)}"><svg class="ic"><use href="#i-play"/></svg>${esc(L('연습', '练习'))}</button>
        <button class="icon-btn danger" type="button" data-act="dellink" data-idx="${P.links.indexOf(l)}" aria-label="${esc(L('삭제', '删除'))}" title="${esc(L('삭제', '删除'))}"><svg class="ic"><use href="#i-trash"/></svg></button>
      </div>
    </div>`).join('');

  // 최근 녹화
  $('recEmpty').hidden = nClip > 0;
  $('recList').innerHTML = P.clips.map((c, i) => `
    <div class="saved-item" data-clip="${i}">
      <div class="si-thumb">${c.thumb ? `<img src="${c.thumb}" alt="">` : ''}<span class="si-dur">${esc(fmtClock(c.duration))}</span></div>
      <div class="si-body">
        <p class="si-title">${esc(c.name)}</p>
        <span class="si-sub">${esc(fmtWhen(c.createdAt))} · <b>${esc(L('녹화', '录制'))}</b>${c.label ? ' · ' + esc(c.label) : ''}</span>
      </div>
      <div class="si-actions">
        <button class="icon-btn" type="button" data-act="preview" data-idx="${i}" aria-label="${esc(L('미리보기', '预览'))}" title="${esc(L('미리보기', '预览'))}"><svg class="ic"><use href="#i-play"/></svg></button>
        <button class="icon-btn" type="button" data-act="share" data-idx="${i}" aria-label="${esc(L('사진첩에 저장', '保存到相册'))}" title="${esc(L('사진첩에 저장', '保存到相册'))}"><svg class="ic"><use href="#i-share"/></svg></button>
        <button class="icon-btn" type="button" data-act="download" data-idx="${i}" aria-label="${esc(L('파일로 다운로드', '下载文件'))}" title="${esc(L('파일로 다운로드', '下载文件'))}"><svg class="ic"><use href="#i-download"/></svg></button>
        <button class="icon-btn danger" type="button" data-act="delclip" data-idx="${i}" aria-label="${esc(L('삭제', '删除'))}" title="${esc(L('삭제', '删除'))}"><svg class="ic"><use href="#i-trash"/></svg></button>
      </div>
    </div>`).join('');
}

function wireSaved() {
  $('viewSaved').addEventListener('click', e => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'play') {
      const key = btn.dataset.key;
      const v = P.favs.find(x => x.key === key) || P.recent.find(x => x.key === key) || P.feed.videos.find(x => (x.id || `${x.platform}:${x.vid}`) === key);
      if (v) openItem(v);
    } else if (act === 'unfav') {
      toggleFavByKey(btn.dataset.key);
    } else if (act === 'playlink') {
      const l = P.links[parseInt(btn.dataset.idx, 10)];
      if (l) openItem(l);
    } else if (act === 'dellink') {
      const idx = parseInt(btn.dataset.idx, 10);
      P.links.splice(idx, 1); lsSet('kpop.links', P.links); renderSaved();
      toast(L('링크를 삭제했어요.', '已删除链接。'));
    } else if (act === 'preview') {
      const c = P.clips[parseInt(btn.dataset.idx, 10)];
      if (c) showResult(c);
    } else if (act === 'share') {
      const c = P.clips[parseInt(btn.dataset.idx, 10)];
      if (c) shareClip(c);
    } else if (act === 'download') {
      const c = P.clips[parseInt(btn.dataset.idx, 10)];
      if (c) triggerDownload(c.url, c.name);
    } else if (act === 'delclip') {
      const idx = parseInt(btn.dataset.idx, 10);
      const c = P.clips[idx];
      if (!c) return;
      try { URL.revokeObjectURL(c.url); } catch (err) { /* ignore */ }
      P.clips.splice(idx, 1); renderSaved();
      toast(L('녹화본을 삭제했어요.', '已删除录制。'));
    }
  });
  ['btnGoExplore1'].forEach(id => { const el = $(id); if (el) el.addEventListener('click', () => showTab('explore')); });
}

/* ═══════════════════════════════════════════════════════════════
   이벤트 바인딩 — 연습 화면
   ═══════════════════════════════════════════════════════════════ */
function applySplitUI() {
  $('stageWrap').dataset.split = P.split;
  $('btnSplitOrient').setAttribute('aria-pressed', P.split === 'side' ? 'true' : 'false');
  $('splitLabel').textContent = P.split === 'stack' ? L('좌우 분할', '左右分屏') : L('위아래 분할', '上下分屏');
}

function bindPractice() {
  document.addEventListener('pointerdown', () => { ensureAudio(); }, { once: true, capture: true });

  $('btnPickFromFeed').addEventListener('click', () => showTab('explore'));
  $('btnUpload').addEventListener('click', () => $('ownVideoInput').click());
  $('ownVideoInput').addEventListener('change', e => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (file) loadCustomFile(file);
  });
  $('btnPasteLink').addEventListener('click', openPasteModal);

  // 포스터 클릭 = 재생 / B站 플레이어 열기
  $('demoPoster').addEventListener('click', onPosterClick);

  // 시범 비디오 이벤트
  const v = demoVideo();
  v.addEventListener('loadeddata', () => {
    if (isYtMode() || isBiliMode()) return;
    $('demoPlaceholder').hidden = true;
    updateDemoProgress(v.currentTime);
    updatePlayUI();
  });
  v.addEventListener('canplay', () => { if (!isEmbedMode()) $('demoPlaceholder').hidden = true; });
  v.addEventListener('timeupdate', () => {
    if (isEmbedMode()) return;
    updateDemoProgress(v.currentTime);
    checkAbLoop(v.currentTime);
  });
  v.addEventListener('play', () => { playUiCache = null; updatePlayUI(); });
  v.addEventListener('pause', () => { playUiCache = null; updatePlayUI(); });
  v.addEventListener('ended', () => { playUiCache = null; updatePlayUI(); });
  v.addEventListener('error', () => {
    if (isEmbedMode() || P.type === 'none') return;
    setDemoPlaceholder(L('영상을 불러오지 못했어요. 다른 파일을 선택해 주세요.', '无法加载视频，请换一个文件。'), true);
  });
  v.addEventListener('seeked', () => {
    const ab = P.ab;
    if (ab.seeking) { ab.seeking = false; clearTimeout(ab.seekTimer); }
    if (ab.on && ab.resume) {
      ab.resume = false;
      if (v.paused) v.play().catch(() => {});
    }
  });

  $('btnPlay').addEventListener('click', () => toggleDemoPlay());
  $('btnRestart').addEventListener('click', () => {
    if (isBiliMode()) return;
    seekDemo(0);
    if (!demoIsPlaying()) toggleDemoPlay(true);
  });
  $('speedSeg').addEventListener('click', e => {
    const b = e.target.closest('button[data-speed]');
    if (!b || isBiliMode()) return;
    setDemoSpeed(parseFloat(b.dataset.speed));
  });
  $('btnDemoMirror').addEventListener('click', () => {
    P.mirror = !P.mirror;
    applyDemoMirror();
    savePrefs();
  });
  $('btnSplitOrient').addEventListener('click', () => {
    P.split = P.split === 'stack' ? 'side' : 'stack';
    applySplitUI();
    savePrefs();
    applyRecModeUI();
    updateTrackOverlay();
  });
  $('btnSwap').addEventListener('click', () => {
    P.swap = !P.swap;
    $('stageWrap').dataset.swap = P.swap ? 'true' : 'false';
    $('btnSwap').setAttribute('aria-pressed', P.swap ? 'true' : 'false');
  });

  $('demoSeek').addEventListener('input', e => {
    if (isBiliMode()) return;
    const dur = demoDuration();
    if (!dur) return;
    seekDemo(parseFloat(e.target.value) / 100 * dur);
  });

  $('btnSetA').addEventListener('click', () => setAbPoint('a'));
  $('btnSetB').addEventListener('click', () => setAbPoint('b'));
  $('btnAbToggle').addEventListener('click', () => {
    const ab = P.ab;
    const { a, b } = ab;
    if (!(a != null && b != null && b > a)) { toast(L('A 지점과 B 지점을 먼저 지정해 주세요.', '请先设定 A 点和 B 点。')); return; }
    ab.on = !ab.on;
    if (ab.on) {
      startAbLoop();
      const t = demoCurrentTime();
      if (t < a || t >= b - 0.05) seekDemo(a);
    } else {
      stopAbLoop();
    }
    updateAbMarkers();
    updateDemoProgress(demoCurrentTime());
  });
  $('btnAbClear').addEventListener('click', () => { resetAb(); updateDemoProgress(demoCurrentTime()); });

  $('chkCountdown').addEventListener('change', e => { P.countdown = e.target.checked; });
  $('chkDemoSound').addEventListener('change', e => {
    P.demoAudible = e.target.checked;
    const a = ensureAudio();
    if (a && a.demoGain) a.demoGain.gain.value = P.demoAudible ? 1 : 0;
    else demoVideo().muted = !P.demoAudible;
  });
  $('btnMic').addEventListener('click', () => setMic(!P.micOn));
  $('btnCamEnable').addEventListener('click', () => { enableCamera(); });
  $('btnCamEnable2').addEventListener('click', () => {
    if (P.cam.on) { disableCamera(); toast(L('카메라를 껐어요.', '已关闭摄像头。')); }
    else enableCamera();
  });
  $('btnCamFlip').addEventListener('click', () => { if (!P.rec.active) flipCamera(); });
  $('btnLens').addEventListener('click', () => { if (!P.rec.active) toggleLens(); });
  selfVideo().addEventListener('loadedmetadata', () => { applyRecModeUI(); updateTrackOverlay(); });

  $('recModeSeg').addEventListener('click', e => {
    const b = e.target.closest('button[data-recmode]');
    if (!b || b.disabled || P.rec.active) return;
    if (b.dataset.recmode === 'split' && isEmbedMode()) { toast(L('외부 링크 영상 모드에서는 내 모습만 녹화돼요. 내 영상 파일을 올리면 2분할 녹화를 할 수 있어요.', '外部链接模式下只录下你的画面。导入本地视频文件即可进行 2 分屏录制。')); return; }
    P.recMode = b.dataset.recmode;
    updateTrackOverlay();
    applyRecModeUI();
  });

  $('btnTrack').addEventListener('click', () => { if (!P.rec.active) setTrack(!P.track.on); });
  $('btnRecord').addEventListener('click', onRecordClick);
  $('btnStop').addEventListener('click', stopRecording);
}

function bindModals() {
  // 링크 붙여넣기
  $('btnPasteClose').addEventListener('click', closePasteModal);
  $('btnPasteCancel').addEventListener('click', closePasteModal);
  $('btnPasteAdd').addEventListener('click', submitPaste);
  $('pasteInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); submitPaste(); } });
  $('pasteModal').addEventListener('click', e => { if (e.target === $('pasteModal')) closePasteModal(); });

  // 결과 모달
  $('btnResultClose').addEventListener('click', hideResult);
  $('resultModal').addEventListener('click', e => { if (e.target === $('resultModal')) hideResult(); });
  $('btnResultAgain').addEventListener('click', () => { hideResult(); window.scrollTo({ top: 0, behavior: 'auto' }); });
  $('btnShare').addEventListener('click', () => shareClip(P.lastClip));
}

/* ═══════════════════════════════════════════════════════════════
   시작
   ═══════════════════════════════════════════════════════════════ */
function bindTabs() {
  $('tabExplore').addEventListener('click', () => showTab('explore'));
  $('tabPractice').addEventListener('click', () => showTab('practice'));
  $('tabSaved').addEventListener('click', () => showTab('saved'));
  $('brandHome').addEventListener('click', e => { e.preventDefault(); showTab('explore'); });
  $('themeToggle').addEventListener('click', () => applyTheme(P.theme === 'dark' ? 'light' : 'dark', true));
}

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (!/^https?:$/.test(location.protocol)) return;
  try {
    // scope 는 sw.js 위치의 디렉터리 기준(./ 또는 ../)이라야 GitHub Pages 하위 경로(/kpop-dance/)에서도 등록된다
    navigator.serviceWorker.register(BASE + 'sw.js', { scope: BASE || './' }).catch(() => {});
  } catch (e) { /* ignore */ }
}

function init() {
  loadUserData();
  applyTheme(document.documentElement.dataset.theme || 'dark', false);
  bindTabs();
  wireFeed();
  bindPractice();
  bindModals();
  wireSaved();
  updateExtSearch();
  updateBadge();
  renderSaved();
  applySplitUI();
  syncCamUI();
  syncMicUI();
  syncRecordUI();
  syncTrackUI();
  updateCamFacingUI();
  updateTrackOverlay();
  setNowPlaying();
  updatePlayUI();
  loadFeed();
  registerSW();
}

/* 검증·디버깅용 읽기 전용 핸들 (사용 기능에는 영향 없음) */
try {
  window.KPOP_DEBUG = {
    get state() { return { tab: P.tab, type: P.type, theme: P.theme, speed: P.speed, mirror: P.mirror, split: P.split, swap: P.swap, recMode: P.recMode, eff: effectiveRecMode(), countdown: P.countdown, demoAudible: P.demoAudible, micOn: P.micOn, lang: LANG }; },
    get feed() { return { loaded: P.feed.loaded, failed: P.feed.failed, total: P.feed.videos.length, cat: P.feed.cat, q: P.feed.q, visible: filteredVideos().length, updated: P.feed.updated }; },
    get current() { return P.meta ? Object.assign({}, P.meta) : null; },
    get yt() { return { id: P.yt.id, ready: P.yt.ready, failed: P.yt.failed, state: P.yt.state, time: P.yt.time, duration: P.yt.duration, hasPlayer: !!P.yt.player }; },
    get ab() { return { a: P.ab.a, b: P.ab.b, on: P.ab.on }; },
    get cam() { return { on: P.cam.on, facing: P.cam.facing, w: selfVideo().videoWidth, h: selfVideo().videoHeight, lensPref: P.cam.lensPref, lensKind: P.cam.lensKind, lensLabel: P.cam.lensLabel, zoom: P.cam.zoom, zoomMin: P.cam.zoomMin, zoomMax: P.cam.zoomMax, hasZoom: P.cam.hasZoom, canUltra: P.cam.canUltra }; },
    get track() { return { on: P.track.on, cx: P.track.cx, cy: P.track.cy, rawX: P.track.rawX, rawY: P.track.rawY, conf: P.track.conf }; },
    get rec() { return { active: P.rec.active, W: P.rec.W, H: P.rec.H, mode: P.rec.mode, trackOn: P.rec.trackOn, canvas: P.rec.canvas }; },
    get favs() { return P.favs.map(f => f.key); },
    get recent() { return P.recent.map(r => r.key); },
    get links() { return P.links.map(l => l.key || `${l.platform}:${l.vid}`); },
    get clips() { return P.clips.map(c => ({ name: c.name, duration: c.duration, size: c.blob.size, label: c.label })); },
    computeRecSize, getTrackCrop, selfCropRect, selfPanelAspect, trackZoom, trackZoomFor, TRACK_ZOOM_ULTRA, TRACK_ZOOM_WIDE, recLandscapeHint,
    openItemByKey,
    setDemoTimeForTest(t) { if (isYtMode()) { P.yt.time = t; P.yt.mockTime = t; } updateDemoProgress(t); checkAbLoop(t); }
  };
} catch (e) { /* ignore */ }

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
else init();

})();
