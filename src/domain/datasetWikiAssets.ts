/**
 * WO-154：資料集網頁（Wiki）內嵌的 CSS 與腳本。外觀對照九方 2026-12-04 核可的樣品：
 * 森林綠色票固定寫死（不跟裝置主題）、字型用系統字型（決-2，不包芫荽）。
 * 這裡不得出現任何外部網址；腳本不發 fetch、不讀寫 localStorage、不用 eval。
 */

export const DATASET_WIKI_CSS = String.raw`
:root {
  --bg: #121A16;
  --panel: #18221D;
  --editor: #1D2B24;
  --text: #E4E9E3;
  --muted: #9FB0A6;
  --accent: #8FCBB5;
  --on-accent: #121A16;
  --border: #2A3A32;
  --final: #E3C26F;
  --warning: #E89A5C;
  --danger: #E06C75;
  --folder: #B9AD8C;
  --code-text: #C5BEE0;
  --search-current: #E5C07B;
  --accent-soft: color-mix(in srgb, var(--accent) 18%, transparent);
  --button-bg: color-mix(in srgb, var(--text) 5%, var(--panel));
  --hover: color-mix(in srgb, var(--text) 8%, var(--panel));
  --input-bg: var(--bg);
  --hit: 36px;
  --sidebar-w: 280px;
  color-scheme: dark;
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: var(--bg); color: var(--text); }
body {
  font-family: "Iansui", "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif;
  font-size: 14px;
  line-height: 1.5;
  font-synthesis: weight;
  -webkit-font-smoothing: antialiased;
}
button, input { font-family: inherit; }
button { cursor: pointer; }
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }

.app {
  height: 100%;
  display: grid;
  grid-template-rows: auto 1fr;
  grid-template-columns: var(--sidebar-w) 1fr;
  grid-template-areas: "top top" "side main";
}
.topbar {
  grid-area: top;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 56px;
  padding: 8px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--bg);
}
.menu-btn {
  display: none;
  min-width: 44px;
  min-height: 44px;
  padding: 0 10px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--button-bg);
  color: var(--text);
  font-size: 14px;
}
.brand { min-width: 0; flex: 1; }
.brand-title { margin: 0; font-size: 18px; font-weight: 700; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.brand-meta { margin: 2px 0 0; color: var(--muted); font-size: 12px; }
.search-wrap { position: relative; width: min(360px, 42vw); flex: none; }
.search-wrap input {
  width: 100%;
  height: 40px;
  padding: 0 12px 0 36px;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--input-bg);
  color: var(--text);
  font-size: 14px;
}
.search-wrap input::placeholder { color: var(--muted); }
.search-icon {
  position: absolute;
  left: 12px;
  top: 50%;
  transform: translateY(-50%);
  width: 16px;
  height: 16px;
  color: var(--muted);
  pointer-events: none;
}
.sidebar {
  grid-area: side;
  border-right: 1px solid var(--border);
  background: var(--bg);
  overflow: auto;
  padding: 12px 10px 24px;
}
.nav-item, .nav-sub, .nav-cat {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  text-align: left;
  border: 0;
  background: transparent;
  color: var(--text);
  border-radius: 8px;
  text-decoration: none;
  font: inherit;
}
.nav-item { min-height: var(--hit); padding: 6px 10px; font-size: 14px; }
.nav-item:hover, .nav-sub:hover { background: var(--hover); text-decoration: none; }
.nav-item.is-current, .nav-sub.is-current { background: var(--accent-soft); color: var(--accent); }
.nav-cat {
  min-height: var(--hit);
  padding: 6px 8px;
  color: var(--folder);
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.02em;
}
.nav-cat .count { margin-left: auto; color: var(--muted); font-weight: 400; }
.nav-sub { min-height: var(--hit); padding: 4px 8px 4px 12px; font-size: 14px; }
.nav-sub .label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex: none;
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--border) 70%, transparent);
}
.dot.is-default { visibility: hidden; }
.indent-1 { padding-left: 28px; }
.indent-2 { padding-left: 44px; }
.nav-section { margin-bottom: 6px; }
.backdrop { display: none; }

.main { grid-area: main; overflow: auto; background: var(--bg); }
.article { max-width: 760px; margin: 0 auto; padding: 28px 32px 64px; }
.kicker { margin: 0 0 8px; color: var(--muted); font-size: 13px; }
.kicker a { color: var(--muted); }
.kicker a:hover { color: var(--accent); }
.article-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin-bottom: 12px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--border);
}
.page-timeline .article-head { margin-bottom: 10px; padding-bottom: 10px; }
.page-timeline .article-head h1 { font-size: 26px; }
.article-head h1 { margin: 0; font-size: 28px; font-weight: 700; line-height: 1.35; word-break: break-word; }
.article-head .dot { width: 12px; height: 12px; margin-top: 12px; }
.home-title { margin: 0 0 14px; font-size: 28px; line-height: 1.35; word-break: break-word; }
.meta-row { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 20px; }
.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  color: var(--muted);
  font-size: 12px;
  line-height: 1;
  background: var(--panel);
}
.chip.time { color: var(--final); border-color: color-mix(in srgb, var(--final) 45%, transparent); }
.chip.ch { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 45%, transparent); }
.chip.back {
  color: var(--warning);
  border-color: color-mix(in srgb, var(--warning) 55%, transparent);
  background: color-mix(in srgb, var(--warning) 10%, transparent);
}
.chip.none { border-style: dashed; }

.prose { font-size: 16px; line-height: 1.8; word-break: break-word; }
.prose p { margin: 0 0 1em; white-space: pre-wrap; }
.prose p.gap { height: 1.8em; margin: 0; }
.prose h2, .prose h3 { margin: 1.4em 0 0.5em; font-weight: 700; line-height: 1.4; }
.prose h2 { font-size: 20px; }
.prose h3 { font-size: 17px; }
.prose ul, .prose ol { margin: 0 0 1em; padding-left: 1.4em; }
.prose li { margin: 0.2em 0; white-space: pre-wrap; }
.prose li::marker { color: var(--muted); }
.prose strong { font-weight: 700; }
.prose em { font-style: italic; }
.prose blockquote { margin: 0 0 1em; padding-left: 12px; border-left: 3px solid var(--border); color: var(--muted); }
.prose blockquote p:last-child { margin-bottom: 0; }
.prose a.wiki-link { border-bottom: 1px dashed color-mix(in srgb, var(--accent) 55%, transparent); }
.prose a.wiki-link:hover { border-bottom-style: solid; text-decoration: none; }
mark { background: color-mix(in srgb, var(--search-current) 35%, transparent); color: inherit; padding: 0 0.1em; border-radius: 2px; }

.block { margin-top: 28px; padding-top: 18px; border-top: 1px solid var(--border); }
.block h2 { margin: 0 0 12px; font-size: 15px; font-weight: 700; color: var(--muted); }
.card-list { display: flex; flex-direction: column; gap: 8px; }
.card-link, .cat-card, .event {
  display: block;
  text-decoration: none;
  color: inherit;
  background: var(--panel);
  border: 1px solid var(--border);
  border-radius: 8px;
}
.card-link, .event { padding: 12px 14px; }
.card-link:hover, .cat-card:hover, .event:hover {
  border-color: color-mix(in srgb, var(--accent) 50%, var(--border));
  text-decoration: none;
}
.t { display: block; font-weight: 700; font-size: 16px; line-height: 1.4; }
.s {
  margin-top: 4px;
  color: var(--muted);
  font-size: 14px;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  overflow: hidden;
}
.child-link { display: flex; align-items: flex-start; gap: 8px; }
.child-link .dot { margin-top: 6px; }
.child-link .body { min-width: 0; flex: 1; }

.home-lead { font-size: 16px; line-height: 1.8; margin: 0 0 22px; color: var(--text); }
.stats { display: flex; flex-wrap: wrap; gap: 8px 18px; margin: 0 0 28px; color: var(--muted); font-size: 13px; }
.stats b { color: var(--text); font-weight: 700; }
.cat-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.cat-card { padding: 16px; }
.cat-card .name { color: var(--folder); font-size: 13px; font-weight: 700; margin-bottom: 6px; }
.teaser { margin: 22px 0 0; }
.note { margin: 28px 0 0; color: var(--muted); font-size: 13px; line-height: 1.6; }

.tl { position: relative; padding-left: 28px; }
.tl::before { content: ""; position: absolute; left: 5px; top: 8px; bottom: 8px; width: 2px; background: var(--border); }
.tl-item { position: relative; margin: 0 0 8px; }
.tl-item .node {
  position: absolute;
  left: -28px;
  top: 18px;
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--accent);
  box-shadow: 0 0 0 3px var(--bg);
}
.tl-item .node.hollow { background: var(--bg); border: 2px dashed var(--muted); box-shadow: 0 0 0 3px var(--bg); }
.event .when { color: var(--final); font-size: 13px; margin-bottom: 2px; }
.event-top { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
.ord { color: var(--muted); font-size: 12px; flex: none; }
.event .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.page-timeline .event { padding: 8px 12px; }
.page-timeline .event .s { -webkit-line-clamp: 1; line-clamp: 1; }
.tl-legend { display: flex; flex-wrap: wrap; gap: 10px; margin: 0 0 16px; color: var(--muted); font-size: 13px; }

.result { padding: 14px 16px; }
.result .path { color: var(--muted); font-size: 12px; margin-bottom: 4px; }
.empty { color: var(--muted); padding: 24px 0; font-size: 15px; }

@media (max-width: 800px) {
  :root { --hit: 44px; }
  .app { grid-template-columns: 1fr; grid-template-areas: "top" "main"; }
  .menu-btn { display: inline-flex; align-items: center; justify-content: center; }
  .search-wrap { width: 42vw; min-width: 132px; flex: 1; }
  .brand { flex: none; max-width: 42%; }
  .brand-meta { display: none; }
  .brand-title { font-size: 16px; }
  .sidebar {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    width: min(86vw, 320px);
    z-index: 30;
    transform: translateX(-105%);
    transition: transform 0.2s ease;
    padding-top: 16px;
  }
  body.nav-open .sidebar { transform: none; box-shadow: 8px 0 24px rgba(0,0,0,0.35); }
  .backdrop {
    display: block;
    position: fixed;
    inset: 0;
    background: rgba(0,0,0,0.45);
    z-index: 20;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.2s ease;
  }
  body.nav-open .backdrop { opacity: 1; pointer-events: auto; }
  .article { padding: 20px 16px 48px; }
  .article-head h1 { font-size: 24px; }
  .cat-grid { grid-template-columns: 1fr; }
}
`;

export const DATASET_WIKI_SCRIPT = String.raw`
(function () {
  var D = JSON.parse(document.getElementById('wiki-data').textContent);
  var L = D.labels;
  var cards = D.cards;
  var byId = {};
  cards.forEach(function (c) { byId[c.id] = c; });
  var main = document.getElementById('main');
  var sidebar = document.getElementById('sidebar');
  var menuBtn = document.getElementById('menuBtn');
  var backdrop = document.getElementById('backdrop');
  var hasTimeline = D.timeline.length > 0;
  var HEX = /^#[0-9a-f]{6}$/;

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fill(tpl, map) {
    return tpl.replace(/\{(\w+)\}/g, function (m, k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : m; });
  }
  function hl(s, q) {
    if (!q) return esc(s);
    var ls = s.toLowerCase();
    var lq = q.toLowerCase();
    if (ls.length !== s.length || lq.length !== q.length) { ls = s; lq = q; }
    var out = '';
    var i = 0;
    var j;
    while ((j = ls.indexOf(lq, i)) >= 0) {
      out += esc(s.slice(i, j)) + '<mark>' + esc(s.slice(j, j + q.length)) + '</mark>';
      i = j + q.length;
    }
    return out + esc(s.slice(i));
  }
  function summary(c) { return c.text.slice(0, 120); }
  function dot(c, keepSpace) {
    if (c.color && HEX.test(c.color)) return '<span class="dot" style="background:' + c.color + '"></span>';
    return keepSpace ? '<span class="dot is-default"></span>' : '';
  }
  function chip(k, t) { return '<span class="chip' + (k ? ' ' + k : '') + '">' + esc(t) + '</span>'; }
  function href(id) { return '#/c/' + id; }

  function renderSidebar(current) {
    var parts = [];
    parts.push('<a class="nav-item' + (current === 'home' ? ' is-current' : '') + '" href="#/">' + esc(L.home) + '</a>');
    if (hasTimeline) {
      parts.push('<a class="nav-item' + (current === 'timeline' ? ' is-current' : '') + '" href="#/timeline">' + esc(L.timeline) + '</a>');
    }
    D.categories.forEach(function (cat) {
      parts.push('<div class="nav-section"><div class="nav-cat"><span>' + esc(cat.name) + '</span><span class="count">' + cat.ids.length + '</span></div>');
      cat.ids.forEach(function (id) {
        var c = byId[id];
        var cur = current === 'c:' + id ? ' is-current' : '';
        parts.push('<a class="nav-sub indent-' + Math.min(c.level, 2) + cur + '" href="' + href(id) + '">' + dot(c, true) + '<span class="label">' + esc(c.title) + '</span></a>');
      });
      parts.push('</div>');
    });
    sidebar.innerHTML = parts.join('');
  }

  function closeNav() {
    document.body.classList.remove('nav-open');
    menuBtn.setAttribute('aria-expanded', 'false');
    backdrop.hidden = true;
  }
  function openNav() {
    document.body.classList.add('nav-open');
    menuBtn.setAttribute('aria-expanded', 'true');
    backdrop.hidden = false;
  }

  function cardList(list) {
    return '<div class="card-list">' + list.map(function (c) {
      return '<a class="card-link child-link" href="' + href(c.id) + '">' + dot(c, true) +
        '<span class="body"><span class="t">' + esc(c.title) + '</span><span class="s">' + esc(summary(c)) + '</span></span></a>';
    }).join('') + '</div>';
  }

  function renderHome() {
    var cats = D.categories.map(function (cat) {
      var first = byId[cat.ids[0]];
      return '<a class="cat-card" href="' + href(first.id) + '"><div class="name">' +
        esc(fill(L.categoryCount, { name: cat.name, n: cat.ids.length })) + '</div><span class="t">' + esc(first.title) +
        '</span><span class="s">' + esc(summary(first)) + '</span></a>';
    }).join('');
    var stats = '<span>' + esc(fill(L.statCategories, { n: D.categories.length })) + '</span><span>' +
      esc(fill(L.statCards, { n: cards.length })) + '</span>';
    if (hasTimeline) stats += '<span>' + esc(fill(L.statEvents, { n: D.timeline.length })) + '</span>';
    var teaser = hasTimeline
      ? '<div class="teaser"><a class="card-link" href="#/timeline"><span class="t">' + esc(L.timeline) + '</span><span class="s">' +
        esc(fill(L.timelineTeaser, { n: D.timeline.length })) + '</span></a></div>'
      : '';
    return '<div class="article"><p class="kicker">' + esc(L.root) + '　·　' + esc(D.exportDate) + '</p>' +
      '<h1 class="home-title">' + esc(D.bookTitle) + '</h1>' +
      (D.lead ? '<p class="home-lead">' + esc(D.lead) + '</p>' : '') +
      '<div class="stats">' + stats + '</div><div class="cat-grid">' + cats + '</div>' + teaser + '</div>';
  }

  function renderCard(id) {
    var c = byId[id];
    if (!c) return '<div class="article"><p class="empty">' + esc(L.notFound) + '</p></div>';
    var crumbs = ['<a href="#/">' + esc(L.root) + '</a>', esc(D.categories[c.cat].name)];
    if (c.parent && byId[c.parent]) crumbs.push('<a href="' + href(c.parent) + '">' + esc(byId[c.parent].title) + '</a>');
    var kids = cards.filter(function (x) { return x.parent === c.id; });
    var related = c.rel.map(function (rid) { return byId[rid]; }).filter(Boolean);
    var extra = '';
    if (kids.length) extra += '<div class="block"><h2>' + esc(fill(L.children, { n: kids.length })) + '</h2>' + cardList(kids) + '</div>';
    if (related.length) extra += '<div class="block"><h2>' + esc(L.related) + '</h2>' + cardList(related) + '</div>';
    var chips = c.chips.length ? '<div class="meta-row">' + c.chips.map(function (x) { return chip(x.k, x.t); }).join('') + '</div>' : '';
    return '<div class="article"><p class="kicker">' + crumbs.join('　／　') + '</p>' +
      '<div class="article-head">' + dot(c, false) + '<h1>' + esc(c.title) + '</h1></div>' + chips +
      '<div class="prose">' + c.html + '</div>' + extra + '</div>';
  }

  function renderTimeline() {
    var items = D.timeline.map(function (ev) {
      var c = byId[ev.id];
      var chips = [];
      if (c.chapter) chips.push(chip('ch', c.chapter));
      else if (ev.none) chips.push(chip('none', L.unassigned));
      if (ev.back) chips.push(chip('back', L.flashback));
      return '<div class="tl-item"><span class="node' + (ev.none ? ' hollow' : '') + '"></span>' +
        '<a class="event" href="' + href(c.id) + '"><div class="event-top"><div class="when">' + esc(c.time) + '</div>' +
        '<div class="ord">' + esc(c.ord) + '</div></div><span class="t">' + esc(c.title) + '</span><span class="s">' + esc(summary(c)) +
        '</span><div class="chips">' + chips.join('') + '</div></a></div>';
    }).join('');
    return '<div class="article page-timeline"><p class="kicker"><a href="#/">' + esc(L.root) + '</a>　／　' + esc(L.timeline) + '</p>' +
      '<div class="article-head"><h1>' + esc(L.timeline) + '</h1></div>' +
      '<p class="tl-legend"><span>' + esc(L.timelineLegend) + '</span>' + chip('back', L.flashback) +
      '<span>' + esc(L.timelineFlashbackNote) + '</span>' + chip('none', L.unassigned) + '</p>' +
      '<div class="tl">' + items + '</div><p class="note">' + esc(L.timelineNote) + '</p></div>';
  }

  function fieldHas(text, q) {
    var lt = text.toLowerCase();
    var lq = q.toLowerCase();
    if (lt.length !== text.length || lq.length !== q.length) { lt = text; lq = q; }
    return lt.indexOf(lq) >= 0;
  }
  function snippet(text, q) {
    var lt = text.toLowerCase();
    var lq = q.toLowerCase();
    if (lt.length !== text.length || lq.length !== q.length) { lt = text; lq = q; }
    var idx = lt.indexOf(lq);
    if (idx < 0) return text.slice(0, 80);
    var start = Math.max(0, idx - 36);
    var end = Math.min(text.length, idx + q.length + 36);
    return (start > 0 ? '……' : '') + text.slice(start, end) + (end < text.length ? '……' : '');
  }
  function previewSource(c, q) {
    if (fieldHas(c.text, q)) return c.text;
    if (fieldHas(c.time, q)) return c.time;
    return c.text;
  }

  function renderSearch(q) {
    var query = (q || '').trim();
    var hits = [];
    if (query) {
      cards.forEach(function (c) {
        var plain = c.title + '\n' + c.text + '\n' + c.time;
        if (fieldHas(plain, query)) hits.push(c);
      });
    }
    var body;
    var info = '';
    if (!query) {
      body = '<p class="empty">' + esc(L.searchEmpty) + '</p>';
    } else if (!hits.length) {
      body = '<p class="empty">' + esc(fill(L.searchNone, { q: query })) + '</p>';
    } else {
      info = '<p class="tl-legend">' + esc(fill(L.searchHits, { n: hits.length, q: query })) + '</p>';
      body = '<div class="card-list">' + hits.map(function (c) {
        return '<a class="card-link result" href="' + href(c.id) + '"><div class="path">' + esc(D.categories[c.cat].name) +
          '</div><span class="t">' + hl(c.title, query) + '</span><span class="s">' + hl(snippet(previewSource(c, query), query), query) + '</span></a>';
      }).join('') + '</div>';
    }
    return '<div class="article"><p class="kicker"><a href="#/">' + esc(L.root) + '</a>　／　' + esc(L.searchTitle) + '</p>' +
      '<div class="article-head"><h1>' + esc(L.searchTitle) + '</h1></div>' + info + body + '</div>';
  }

  function safeDecode(s) {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  }
  function parseHash() {
    var raw = (location.hash || '#/').replace(/^#/, '');
    var cut = raw.indexOf('?');
    var path = cut >= 0 ? raw.slice(0, cut) : raw;
    var qs = cut >= 0 ? raw.slice(cut + 1) : '';
    var parts = path.split('/').filter(Boolean);
    if (parts[0] === 'c' && parts[1]) return { page: 'card', id: parts[1] };
    if (parts[0] === 'timeline' && hasTimeline) return { page: 'timeline' };
    if (parts[0] === 'search') {
      var m = /(?:^|&)q=([^&]*)/.exec(qs);
      return { page: 'search', q: m ? safeDecode(m[1].replace(/\+/g, ' ')) : '' };
    }
    return { page: 'home' };
  }

  function render() {
    var route = parseHash();
    var current = 'home';
    var input = document.getElementById('searchInput');
    if (route.page === 'card') {
      current = 'c:' + route.id;
      main.innerHTML = renderCard(route.id);
    } else if (route.page === 'timeline') {
      current = 'timeline';
      main.innerHTML = renderTimeline();
    } else if (route.page === 'search') {
      current = 'search';
      main.innerHTML = renderSearch(route.q);
      if (document.activeElement !== input) input.value = route.q;
    } else {
      main.innerHTML = renderHome();
    }
    renderSidebar(current);
    main.scrollTop = 0;
    closeNav();
  }

  menuBtn.addEventListener('click', function () {
    if (document.body.classList.contains('nav-open')) closeNav(); else openNav();
  });
  backdrop.addEventListener('click', closeNav);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeNav(); });
  document.getElementById('searchForm').addEventListener('submit', function (e) {
    e.preventDefault();
    location.hash = '#/search?q=' + encodeURIComponent(document.getElementById('searchInput').value.trim());
  });
  window.addEventListener('hashchange', render);
  render();
})();
`;
