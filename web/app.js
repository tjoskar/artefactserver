// The viewer: list (/) and a single file (/view/<project>/<file>). No build step.

const app = document.getElementById('app');
const live = document.getElementById('live');

let files = [];
let filter = new URLSearchParams(location.search).get('p') || '';
let dispose = null; // cleans up the current view (e.g. the 3D scene)
let shownKey = '';  // path + mtime of the shown file, to tell whether it changed

const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
const fileURL = (p) => '/files/' + enc(p);
const viewURL = (p) => '/view/' + enc(p);
const extOf = (n) => (n.includes('.') ? n.split('.').pop().toLowerCase() : '');

function currentPath() {
  if (!location.pathname.startsWith('/view/')) return null;
  return location.pathname.slice(6).split('/').map(decodeURIComponent).join('/');
}

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k);
  return e;
}

function size(n) {
  if (n < 1024) return n + ' B';
  const u = ['kB', 'MB', 'GB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return n.toFixed(n < 10 ? 1 : 0) + ' ' + u[i];
}

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
function ago(iso) {
  const s = (new Date(iso) - Date.now()) / 1000;
  const steps = [[60, 'second'], [3600, 'minute', 60], [86400, 'hour', 3600], [604800, 'day', 86400]];
  if (-s < 60) return 'just now';
  for (const [lim, unit, div] of steps.slice(1)) if (-s < lim) return rtf.format(Math.round(s / div), unit);
  return new Date(iso).toLocaleDateString();
}

async function load() {
  const r = await fetch('/api/files', { cache: 'no-store' });
  files = await r.json();
}

function navigate(url) {
  history.pushState(null, '', url);
  render();
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-nav]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  const u = new URL(a.href);
  if (!u.pathname.startsWith('/view/')) filter = u.searchParams.get('p') || '';
  navigate(a.href);
});
window.addEventListener('popstate', () => {
  filter = new URLSearchParams(location.search).get('p') || '';
  render();
});

function cleanup() {
  if (dispose) { try { dispose(); } catch {} dispose = null; }
  shownKey = '';
}

function render() {
  const p = currentPath();
  if (p == null) renderList();
  else renderView(p);
}

// ---------- Listan ----------

function renderList() {
  cleanup();
  document.title = 'Artifacts';
  const counts = new Map();
  for (const f of files) counts.set(f.project, (counts.get(f.project) || 0) + 1);
  const projects = [...counts.keys()];
  if (filter && !counts.has(filter)) filter = '';
  const shown = filter ? files.filter((f) => f.project === filter) : files;

  const setFilter = (p) => {
    filter = p;
    history.replaceState(null, '', p ? '/?p=' + encodeURIComponent(p) : '/');
    renderList();
  };

  const chips = projects.length > 1 ? el('div', { class: 'chips' },
    el('button', { class: 'chip', 'aria-pressed': String(!filter), onclick: () => setFilter('') },
      'All', el('span', { class: 'n' }, String(files.length))),
    projects.map((p) => el('button', { class: 'chip', 'aria-pressed': String(filter === p), onclick: () => setFilter(p) },
      p === '_' ? '(no project)' : p, el('span', { class: 'n' }, String(counts.get(p)))))
  ) : null;

  const body = shown.length ? el('div', { class: 'grid' }, shown.map(card)) : el('div', { class: 'empty' },
    'No files yet.', el('br'), 'Agents save to ', el('code', {}, '~/artifacts/<project>/'), '.');

  app.replaceChildren(el('div', { class: 'wrap' }, chips, body));
}

function card(f) {
  const ext = extOf(f.name);
  const thumb = f.kind === 'image'
    ? el('img', { src: fileURL(f.path) + '?v=' + Date.parse(f.mtime), loading: 'lazy', alt: '' })
    : el('span', { class: 'ext ' + f.kind }, ext || '?');
  const sub = [f.project === '_' ? null : f.project, ago(f.mtime), size(f.size)].filter(Boolean).join(' · ');
  const rel = f.path.split('/').slice(1).join('/') || f.name;
  return el('a', { class: 'card', href: viewURL(f.path), 'data-nav': true, title: f.path },
    el('div', { class: 'thumb' }, thumb),
    el('div', { class: 'meta' }, el('div', { class: 'name' }, rel), el('div', { class: 'sub' }, sub)));
}

// ---------- En fil ----------

function renderView(p) {
  const f = files.find((x) => x.path === p);
  const key = f ? f.path + '@' + f.mtime : p + '@missing';
  if (key === shownKey) return; // nothing changed
  cleanup();
  shownKey = key;
  document.title = (f ? f.name : p) + ' · Artifacts';

  // Previous/next within the same project, in list order.
  const sib = f ? files.filter((x) => x.project === f.project) : [];
  const i = sib.findIndex((x) => x.path === p);
  const prev = i > 0 ? sib[i - 1] : null;
  const next = i >= 0 && i < sib.length - 1 ? sib[i + 1] : null;

  const back = f ? (f.project === '_' ? '/' : '/?p=' + encodeURIComponent(f.project)) : '/';
  const bar = el('div', { class: 'vbar' },
    el('a', { class: 'btn', href: back, 'data-nav': true }, '←'),
    el('div', { class: 'vtitle' },
      el('div', { class: 'name' }, f ? f.name : p),
      el('div', { class: 'sub' }, f ? [f.project === '_' ? null : f.project, ago(f.mtime), size(f.size)].filter(Boolean).join(' · ') : 'This file does not exist (any more).')),
    related(f),
    el('a', { class: 'btn', href: prev ? viewURL(prev.path) : '#', 'data-nav': true, disabled: !prev, title: 'Newer' }, '‹'),
    el('a', { class: 'btn', href: next ? viewURL(next.path) : '#', 'data-nav': true, disabled: !next, title: 'Older' }, '›'),
    f ? el('a', { class: 'btn', href: fileURL(p), target: '_blank', rel: 'noopener' }, 'Open') : null,
    f ? el('a', { class: 'btn primary', href: fileURL(p) + '?download' }, 'Download') : null);

  const body = el('div', { class: 'vbody' });
  app.replaceChildren(el('div', { class: 'viewer' }, bar, body));
  if (f) show(f, body);

  const onKey = (e) => {
    if (e.target.closest('input,textarea')) return;
    if (e.key === 'ArrowLeft' && prev) navigate(viewURL(prev.path));
    if (e.key === 'ArrowRight' && next) navigate(viewURL(next.path));
    if (e.key === 'Escape') navigate(back);
  };
  document.addEventListener('keydown', onKey);
  const inner = dispose;
  dispose = () => { document.removeEventListener('keydown', onKey); inner && inner(); };
}

// Sibling files with the same name but another extension, e.g. holder.scad ↔ holder.stl ↔ holder.png.
function related(f) {
  if (!f) return null;
  const stem = (p) => p.replace(/\.[^./]+$/, '');
  const same = files.filter((x) => stem(x.path) === stem(f.path));
  if (same.length < 2) return null;
  same.sort((a, b) => extOf(a.name).localeCompare(extOf(b.name)));
  return el('div', { class: 'rel' }, same.map((x) => x.path === f.path
    ? el('span', { class: 'btn on' }, extOf(x.name).toUpperCase())
    : el('a', { class: 'btn', href: viewURL(x.path), 'data-nav': true }, extOf(x.name).toUpperCase())));
}

function htmlView(f, url) {
  const frame = el('iframe', { src: url, title: f.name, sandbox: 'allow-scripts allow-forms allow-popups allow-modals' });
  const page = el('div', { class: 'page' }, frame);
  const src = el('pre', { class: 'text', hidden: true });
  let loaded = false;
  const modes = { Page: 'page', Mobile: 'mobile', Source: 'source' };
  const seg = el('div', { class: 'seg' });
  const set = (m) => {
    for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.m === m));
    page.hidden = m === 'source';
    page.classList.toggle('mobile', m === 'mobile');
    src.hidden = m !== 'source';
    if (m === 'source' && !loaded) {
      loaded = true;
      src.textContent = 'Loading…';
      fetch(url).then((r) => r.text()).then((t) => { src.textContent = t; });
    }
  };
  for (const [label, m] of Object.entries(modes)) {
    seg.append(el('button', { class: 'chip', 'data-m': m, onclick: () => set(m) }, label));
  }
  set('page');
  return el('div', { class: 'htmlview' }, el('div', { class: 'htmlbar' }, seg), page, src);
}

function show(f, body) {
  const url = fileURL(f.path) + '?v=' + Date.parse(f.mtime);
  const ext = extOf(f.name);
  switch (f.kind) {
    case 'image': {
      const box = el('div', { class: 'imgview' }, el('img', { src: url, alt: f.name }));
      box.addEventListener('click', () => box.classList.toggle('full'));
      body.append(box);
      return;
    }
    case 'model': {
      const box = el('div', { class: 'stage' });
      body.append(box);
      let alive = true, inner = null;
      dispose = () => { alive = false; inner && inner(); };
      import('./model.js')
        .then((m) => m.showModel(box, url, ext))
        .then((d) => { if (alive) inner = d; else d(); })
        .catch((err) => box.replaceChildren(el('div', { class: 'msg' }, 'Could not show the model: ' + err.message)));
      return;
    }
    case 'html':
      body.append(htmlView(f, url));
      return;
    case 'pdf':
      body.append(el('iframe', { class: 'pdf', src: url, title: f.name }));
      return;
    case 'video':
      body.append(el('div', { class: 'media' }, el('video', { src: url, controls: true, playsinline: true })));
      return;
    case 'audio':
      body.append(el('div', { class: 'media' }, el('audio', { src: url, controls: true })));
      return;
    case 'text': {
      if (f.size > 2 * 1024 * 1024) {
        body.append(el('div', { class: 'msg' }, 'This file is too large to show (' + size(f.size) + '). Download it instead.'));
        return;
      }
      const pre = el('pre', { class: 'text' }, 'Loading…');
      body.append(pre);
      fetch(url).then((r) => r.text()).then((t) => { pre.textContent = t; });
      return;
    }
    default:
      body.append(el('div', { class: 'msg' }, 'This file type cannot be shown here (.' + (ext || '?') + ').', el('br'), 'Use Download.'));
  }
}

// ---------- Live-uppdatering ----------

// Over plain HTTP/1.1 the browser allows only 6 connections per host, and
// every open stream holds one. So only visible tabs keep a stream open;
// otherwise a 7th tab never gets a connection and just spins.
let es = null;

async function refresh() {
  await load();
  if (currentPath() == null) renderList();
  else render(); // renderView only redraws if the file changed
}

function connect() {
  if (es) return;
  es = new EventSource('/events');
  es.onopen = () => live.classList.add('on');
  es.onerror = () => live.classList.remove('on'); // EventSource reconnects on its own
  es.addEventListener('change', refresh);
}

function disconnect() {
  if (!es) return;
  es.close();
  es = null;
  live.classList.remove('on');
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    disconnect();
  } else {
    connect();
    refresh(); // catch up on changes missed while hidden
  }
});
window.addEventListener('pagehide', disconnect);
window.addEventListener('pageshow', (e) => {
  if (e.persisted && !document.hidden) { connect(); refresh(); } // back/forward cache
});

await load();
render();
if (!document.hidden) connect();
