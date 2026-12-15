import DOMPurify from 'dompurify';

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
export const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');
export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
export const timeout = (p, ms) => Promise.race([p, new Promise((_, j) => setTimeout(() => j(new Error('timeout')), ms))]);
export const STATUS = { idea: '구상', draft: '초안', revise: '퇴고', done: '완성' };

// 기기에서 마지막으로 고친 표시. 동기화할 때 바뀐 글을 찾는 데 씀
export const modOf = (r) => r?.mod || r?.updated || r?.order || 0;
export const nextMod = (r) => Math.max(Date.now(), modOf(r) + 1);

// 백업 파일이나 서버에서 온 정보를 알맞은 모양으로 맞춤
export const normMeta = (d, id) => {
  const updated = +d.updated || Date.now();
  return {
    id, title: String(d.title || '').slice(0, 200), excerpt: String(d.excerpt || '').slice(0, 200),
    folder: String(d.folder || ''), status: STATUS[d.status] ? d.status : 'draft', pinned: !!d.pinned, trashed: !!d.trashed, trashedAt: +d.trashedAt || 0,
    created: +d.created || Date.now(), updated, mod: +d.mod || updated, chars: +d.chars || 0, nospace: +d.nospace || 0,
    goal: +d.goal || 0, memo: String(d.memo || '').slice(0, 2000),
  };
};
export const normFolder = (f, id) => ({ id, name: String(f.name || '폴더').slice(0, 60), order: +f.order || 0, mod: modOf(f) });

export const LS = {
  get(k, d) {
    try {
      const v = localStorage.getItem('gb.' + k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('gb.' + k, JSON.stringify(v));
    } catch {}
  },
};

export function when(t) {
  if (!t) return '';
  const d = new Date(t), now = new Date(), diff = (now - d) / 1000;
  if (diff < 60) return '방금';
  if (diff < 3600) return Math.floor(diff / 60) + '분 전';
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const dd = Math.round((day(now) - day(d)) / 864e5);
  if (dd === 0) return Math.floor(diff / 3600) + '시간 전';
  if (dd === 1) return '어제';
  if (dd < 7) return dd + '일 전';
  return d.getFullYear() === now.getFullYear()
    ? `${d.getMonth() + 1}월 ${d.getDate()}일`
    : `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
}

/* ---------- 글자수 ---------- */
const BLOCK = /^(P|DIV|H[1-6]|LI|BLOCKQUOTE|UL|OL|HR|PRE)$/;
export function plain(node) {
  let s = '';
  for (const c of node.childNodes) {
    if (c.nodeType === 3) s += c.nodeValue;
    else if (c.nodeType === 1) {
      const t = c.tagName;
      if (t === 'FIGURE') continue;
      if (t === 'BR') { s += '\n'; continue; }
      s += plain(c);
      if (BLOCK.test(t)) s += '\n';
    }
  }
  return s;
}
// 공백 포함/제외 글자수, 원고지(200자: 20칸 x 10줄, 문단 첫 칸 들여쓰기) 매수, 어절, 문단
export function countText(root) {
  const text = plain(root).replace(/ /g, ' ');
  const paras = text.split('\n').map((x) => x.replace(/\s+$/, '')).filter((x) => x.trim());
  const all = [...text.replace(/[\r\n]/g, '')].length;
  const ns = [...text.replace(/\s/g, '')].length;
  const lines = paras.reduce((s, p) => s + Math.ceil(([...p.trim()].length + 1) / 20), 0);
  return { all, ns, ms: Math.ceil(lines / 10), words: text.split(/\s+/).filter(Boolean).length, paras: paras.length, text };
}

/* ---------- 임베드 ---------- */
export function parseEmbed(u) {
  let m;
  if ((m = u.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([\w-]{11})/)))
    return { kind: 'youtube', id: m[1], name: 'YouTube 영상' };
  if ((m = u.match(/vimeo\.com\/(?:video\/)?(\d+)/))) return { kind: 'vimeo', id: m[1], name: 'Vimeo 영상' };
  if ((m = u.match(/open\.spotify\.com\/(track|album|playlist|episode)\/(\w+)/)))
    return { kind: 'spotify', id: m[1] + '/' + m[2], name: 'Spotify' };
  return { kind: 'link', id: '', name: '웹 링크' };
}
export function embedSrc(k, id) {
  if (!/^[\w/-]+$/.test(id || '')) return '';
  return k === 'youtube' ? 'https://www.youtube-nocookie.com/embed/' + id
    : k === 'vimeo' ? 'https://player.vimeo.com/video/' + id
    : k === 'spotify' ? 'https://open.spotify.com/embed/' + id : '';
}
const PLAY = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
// 저장된 HTML의 figure에 편집 불가 표시와 임베드 카드/재생 창을 붙임
export function hydrate(root) {
  root.querySelectorAll('figure').forEach((f) => {
    f.setAttribute('contenteditable', 'false');
    if (f.classList.contains('emb') && !f.querySelector('.emb-card')) {
      const u = f.dataset.url || '', cap = f.dataset.cap || '', p = parseEmbed(u);
      const safe = /^https:\/\//.test(u) ? u : '#';
      f.innerHTML = `<div class="emb-card"><span class="pl">${PLAY}</span><div><b>${esc(cap || p.name)}</b><a href="${esc(safe)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a></div></div>`;
      const src = embedSrc(f.dataset.kind, f.dataset.eid);
      if (src) {
        const d = document.createElement('div');
        d.className = 'emb-frame';
        const fr = document.createElement('iframe');
        fr.src = src;
        fr.loading = 'lazy';
        fr.allow = 'encrypted-media; picture-in-picture; fullscreen';
        d.append(fr);
        f.append(d);
      }
    }
  });
}
// 편집기 DOM → 저장용 HTML (임베드는 data 속성만 남김)
export function cleanHTML(ed) {
  const c = ed.cloneNode(true);
  c.querySelectorAll('figure').forEach((f) => {
    f.removeAttribute('contenteditable');
    f.classList.remove('sel');
    if (f.classList.contains('emb')) f.innerHTML = '';
  });
  c.querySelectorAll('[contenteditable]').forEach((n) => n.removeAttribute('contenteditable'));
  return c.innerHTML;
}
export function sanitize(h) {
  return DOMPurify.sanitize(h, {
    FORBID_TAGS: ['style', 'form', 'input', 'button', 'textarea', 'select', 'iframe', 'script', 'object', 'embed'],
    ADD_ATTR: ['target', 'controls', 'playsinline', 'preload'],
    ALLOWED_URI_REGEXP: /^(?:https?:|data:image\/|data:video\/|blob:|#)/i,
  });
}

/* ---------- 파일 ---------- */
export async function resizeImg(file) {
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file;
  const url = URL.createObjectURL(file);
  try {
    const im = await new Promise((r, j) => { const i = new Image(); i.onload = () => r(i); i.onerror = j; i.src = url; });
    const k = Math.min(1, 1800 / Math.max(im.width, im.height));
    if (k === 1 && file.size < 1.5e6) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(im.width * k);
    c.height = Math.round(im.height * k);
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    return await new Promise((r) => c.toBlob((b) => r(b || file), 'image/jpeg', 0.86));
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(url);
  }
}
export const toDataURL = (b) =>
  new Promise((r, j) => { const f = new FileReader(); f.onload = () => r(f.result); f.onerror = j; f.readAsDataURL(b); });

export function saveFile(name, data, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.download = name.replace(/[\\/:*?"<>|]/g, '_');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
