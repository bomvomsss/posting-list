import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import FindBar from './FindBar.jsx';
import SyncButton from './SyncButton.jsx';
import { useUI } from './UI.jsx';
import { pasteHTML } from '../lib/paste.js';
import { LS, cleanHTML, countText, esc, fmt, hydrate, parseEmbed, resizeImg, sanitize, saveFile, toDataURL } from '../lib/util.js';

const DEFAULT_PREFS = { indent: false, outline: true };
const STATE_CMDS = ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList', 'justifyCenter', 'justifyRight'];
const MAX_VIDEO = 25e6;

const figHTML = (kind, src, alt = '') =>
  kind === 'img'
    ? `<figure class="img" data-size="l"><img src="${esc(src)}" alt="${esc(alt)}"></figure><p><br></p>`
    : `<figure class="vid" data-size="l"><video src="${esc(src)}" controls playsinline preload="metadata"></video></figure><p><br></p>`;

export default function Editor({ sync, doc, docs, folders, apiRef, loadBody, saveBody, updateDoc, createFolder, newDoc, dupDoc, failSave }) {
  const { ask, menu, popKey, toast } = useUI();
  const edRef = useRef(), titleRef = useRef(), paperRef = useRef(), imgRef = useRef(), vidRef = useRef();
  const docRef = useRef(doc);
  docRef.current = doc;
  const range = useRef(null), dirty = useRef(false), saveT = useRef(), countT = useRef(), selFig = useRef(null), linkEl = useRef(null);

  const [title, setTitle] = useState(doc.title || '');
  const titleVal = useRef(title);
  const [loading, setLoading] = useState(!doc.fresh);
  const [saved, setSaved] = useState({ text: '', err: false });
  const [counts, setCounts] = useState({ all: doc.chars || 0, ns: doc.nospace || 0, ms: 0, words: 0, paras: 0, text: '' });
  const [selCount, setSelCount] = useState(0);
  const [active, setActive] = useState({});
  const [mbar, setMbar] = useState(null);
  const [ltip, setLtip] = useState(null);
  const [sheet, setSheet] = useState(false);
  const [focus, setFocus] = useState(false);
  const [find, setFind] = useState(null); // 찾기·바꾸기 막대
  const [prefs, setPrefsState] = useState(() => ({ ...DEFAULT_PREFS, ...LS.get('prefs', {}) }));
  const setPrefs = (p) => setPrefsState((o) => { const n = { ...o, ...p }; LS.set('prefs', n); return n; });

  // 글자수를 다시 계산
  const refresh = useCallback(() => {
    const ed = edRef.current;
    if (!ed) return;
    setCounts(countText(ed));
  }, []);

  // 왼쪽 문서 목록: 홈과 같은 폴더 순서로 묶고, 폴더 안은 최근 수정순
  const fNames = new Map(folders.map((f) => [f.id, f.name]));
  const others = docs.filter((d) => !d.trashed && (!d.fresh || d.id === doc.id)).sort((a, b) => b.updated - a.updated);
  const docGroups = [
    ...[...folders].sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name, 'ko')).map((f) => ({ id: f.id, name: f.name, docs: others.filter((d) => d.folder === f.id) })),
    { id: '', name: '미분류', docs: others.filter((d) => !d.folder || !fNames.has(d.folder)) },
  ].filter((g) => g.docs.length);

  /* ---------- 본문 불러오기 ---------- */
  useEffect(() => {
    let alive = true;
    const ed = edRef.current;
    (async () => {
      let html = '';
      if (!doc.fresh) {
        try { html = await loadBody(doc.id); } catch (e) {
          console.error(e);
          if (alive) { setSaved({ text: '본문을 불러오지 못했어요', err: true }); setLoading(false); }
          return;
        }
      }
      if (!alive) return;
      ed.innerHTML = sanitize(html || '');
      hydrate(ed);
      setLoading(false);
      setSaved({ text: doc.fresh ? '' : '저장됨', err: false });
      refresh();
      if (doc.fresh) titleRef.current.focus();
    })();
    return () => { alive = false; };
    // 문서가 바뀌면 컴포넌트가 새로 만들어지므로(key) 처음 한 번만 실행
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 제목 칸 높이를 글 길이와 화면 폭에 맞춤 (긴 제목은 여러 줄)
  // CSS field-sizing을 지원하는 브라우저는 CSS가 알아서 맞추고, 아니면 여기서 높이를 계산함
  const fitTitle = useCallback(() => {
    const t = titleRef.current;
    if (!t || CSS.supports('field-sizing', 'content')) return;
    t.style.height = 'auto';
    t.style.height = t.scrollHeight + 'px';
  }, []);
  useLayoutEffect(fitTitle, [title, fitTitle]);
  useEffect(() => {
    let w = 0;
    const ro = new ResizeObserver(([e]) => { if (e.contentRect.width !== w) { w = e.contentRect.width; fitTitle(); } });
    ro.observe(titleRef.current);
    return () => ro.disconnect();
  }, [fitTitle]);

  useEffect(() => {
    const old = document.title;
    return () => { document.title = old; };
  }, []);
  useEffect(() => { document.title = (title.trim() || '제목 없는 문서') + ' - 문서'; }, [title]);

  useEffect(() => {
    document.body.classList.toggle('focus', focus);
    return () => document.body.classList.remove('focus');
  }, [focus]);

  /* ---------- 저장 ---------- */
  // 화면에서 지금 내용을 바로 읽어 두고(동기), 저장은 그다음에(비동기)
  const capture = useCallback(() => {
    const ed = edRef.current;
    const c = countText(ed);
    return {
      html: cleanHTML(ed),
      c,
      empty: !titleVal.current.trim() && c.all === 0 && !ed.querySelector('figure'),
    };
  }, []);

  const write = useCallback(async ({ html, c }) => {
    const id = docRef.current.id;
    try {
      await saveBody(id, html);
      await updateDoc(id, {
        title: titleVal.current.trim().slice(0, 200),
        excerpt: c.text.replace(/\s+/g, ' ').trim().slice(0, 160),
        chars: c.all, nospace: c.ns, updated: Date.now(),
      });
      if (!dirty.current) setSaved({ text: '저장됨', err: false });
    } catch (e) {
      dirty.current = true;
      setSaved({ text: '저장 안 됨', err: true });
      failSave(e);
    }
  }, [saveBody, updateDoc, failSave]);

  const saveNow = useCallback(async () => {
    clearTimeout(saveT.current);
    if (!dirty.current || !edRef.current) return;
    dirty.current = false;
    await write(capture());
  }, [capture, write]);

  const markDirty = useCallback(() => {
    dirty.current = true;
    setSaved({ text: '저장 중…', err: false });
    clearTimeout(saveT.current);
    saveT.current = setTimeout(saveNow, 1200);
  }, [saveNow]);

  const changed = useCallback(() => {
    markDirty();
    clearTimeout(countT.current);
    countT.current = setTimeout(refresh, 250);
  }, [markDirty, refresh]);

  // 다른 화면으로 넘어가기 전에 App이 부름
  useEffect(() => {
    apiRef.current = {
      id: doc.id,
      dirty: () => dirty.current,
      flush: async () => {
        clearTimeout(saveT.current);
        if (!edRef.current) return { id: doc.id, empty: false };
        const snap = capture();
        if (snap.empty) return { id: doc.id, empty: true };
        if (dirty.current) { dirty.current = false; await write(snap); }
        return { id: doc.id, empty: false };
      },
    };
    return () => { if (apiRef.current?.id === doc.id) apiRef.current = null; };
  }, [apiRef, doc.id, capture, write]);

  useEffect(() => {
    const onHide = () => { if (document.hidden) saveNow(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', saveNow);
    return () => { document.removeEventListener('visibilitychange', onHide); window.removeEventListener('pagehide', saveNow); };
  }, [saveNow]);

  /* ---------- 선택 영역과 서식 ---------- */
  const inEd = (n) => n && edRef.current && (n === edRef.current || edRef.current.contains(n));
  const keepRange = () => { const s = getSelection(); if (s.rangeCount && inEd(s.anchorNode)) range.current = s.getRangeAt(0).cloneRange(); };
  const restoreRange = () => {
    const ed = edRef.current;
    ed.focus({ preventScroll: true });
    const s = getSelection();
    s.removeAllRanges();
    if (range.current) s.addRange(range.current);
    else { const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); s.addRange(r); }
  };
  const updActive = () => {
    const fb = (document.queryCommandValue('formatBlock') || '').toLowerCase();
    const a = { h1: fb === 'h1', h2: fb === 'h2', blockquote: fb === 'blockquote' };
    for (const c of STATE_CMDS) { try { a[c] = document.queryCommandState(c); } catch { a[c] = false; } }
    setActive(a);
  };
  // 본문에서 고른 글자가 있으면 그걸로 찾기 시작
  const openFind = (replace = false) => {
    const s = getSelection();
    const t = s.rangeCount && inEd(s.anchorNode) ? s.toString() : '';
    setFind((o) => ({ seed: t && !t.includes('\n') ? t.slice(0, 100) : '', replace: replace || !!o?.replace, n: (o?.n || 0) + 1 }));
  };
  const cmd = (c, v = null) => { restoreRange(); document.execCommand(c, false, v); changed(); updActive(); };
  const block = (tag) => {
    restoreRange();
    const cur = (document.queryCommandValue('formatBlock') || '').toLowerCase();
    document.execCommand('formatBlock', false, cur === tag && tag !== 'p' ? 'p' : tag);
    changed(); updActive();
  };
  const insertHTML = (h) => { restoreRange(); document.execCommand('insertHTML', false, h); hydrate(edRef.current); changed(); };

  useEffect(() => { try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch {} }, []);

  const positionAt = (el, below) => {
    const pr = paperRef.current.getBoundingClientRect(), r = el.getBoundingClientRect();
    return below ? { top: r.bottom - pr.top + 6, left: Math.max(4, r.left - pr.left), max: pr.width }
      : { top: r.top - pr.top, left: r.left - pr.left + r.width / 2, max: pr.width };
  };

  const linkTip = () => {
    const s = getSelection();
    let n = s.rangeCount ? s.anchorNode : null;
    n = n && n.nodeType === 3 ? n.parentElement : n;
    const a = n?.closest?.('a');
    if (!a || !inEd(a) || a.closest('figure')) { linkEl.current = null; setLtip(null); return; }
    linkEl.current = a;
    setLtip({ href: a.getAttribute('href') || '', ...positionAt(a, true) });
  };

  useEffect(() => {
    const onSel = () => {
      const s = getSelection();
      if (!s.rangeCount || !inEd(s.anchorNode)) return;
      range.current = s.getRangeAt(0).cloneRange();
      updActive();
      linkTip();
      const t = s.isCollapsed ? '' : s.toString().replace(/[\r\n]/g, '');
      setSelCount(t ? [...t].length : 0);
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------- 이미지·영상·임베드·링크 ---------- */
  const addImages = async (files) => {
    toast('이미지를 넣는 중…', 20000);
    try {
      let h = '';
      for (const f of files) h += figHTML('img', await toDataURL(await resizeImg(f)), f.name.replace(/\.[^.]+$/, ''));
      if (h) { insertHTML(h); toast('이미지를 넣었어요'); }
    } catch (e) { console.error(e); toast('이미지를 넣지 못했어요', 4000); }
  };
  const addVideo = async (f) => {
    if (f.size > MAX_VIDEO) return toast(`영상은 ${MAX_VIDEO / 1e6}MB까지 넣을 수 있어요. 더 큰 영상은 유튜브에 올린 뒤 임베드해 주세요.`, 4500);
    toast('영상을 넣는 중…', 60000);
    try { insertHTML(figHTML('vid', await toDataURL(f))); toast('영상을 넣었어요'); } catch (e) { console.error(e); toast('영상을 넣지 못했어요', 4000); }
  };
  const embedDlg = async (pre) => {
    keepRange();
    const url = typeof pre === 'string' ? pre : await ask({
      title: '임베드 넣기', message: '유튜브, 비메오, 스포티파이 주소는 본문 안에서 재생되고, 다른 주소는 링크 카드로 들어갑니다.',
      input: 'url', label: '주소', placeholder: 'https://youtu.be/…', ok: '넣기',
    });
    if (!url) return;
    const u = url.trim();
    if (!/^https:\/\//.test(u)) return toast('https:// 로 시작하는 주소를 넣어 주세요');
    const p = parseEmbed(u);
    const cap = typeof pre === 'string' ? '' : await ask({ title: '설명 붙이기 (선택)', input: 'text', label: '카드에 보일 설명', placeholder: p.name, ok: '완료' });
    insertHTML(`<figure class="emb" data-kind="${p.kind}" data-eid="${esc(p.id)}" data-url="${esc(u)}" data-cap="${esc(cap || '')}"></figure><p><br></p>`);
  };
  const linkDlg = async () => {
    keepRange();
    const txt = range.current ? range.current.toString() : '';
    const url = await ask({
      title: '링크 넣기',
      message: txt ? `「${txt.slice(0, 40)}」에 링크를 겁니다.` : '주소가 그대로 본문에 들어갑니다. 글자에 링크를 걸려면 먼저 글자를 선택하세요.',
      input: 'url', label: '주소', placeholder: 'https://', ok: '넣기',
    });
    if (!url) return;
    let u = url.trim();
    if (!/^https?:\/\//.test(u)) u = 'https://' + u;
    restoreRange();
    if (txt) document.execCommand('createLink', false, u);
    else document.execCommand('insertHTML', false, `<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>&nbsp;`);
    edRef.current.querySelectorAll('a:not([target])').forEach((a) => { a.target = '_blank'; a.rel = 'noopener noreferrer'; });
    changed();
  };

  const pickImg = () => { keepRange(); imgRef.current.click(); };
  const pickVid = () => { keepRange(); vidRef.current.click(); };
  const addHr = () => insertHTML('<hr><p><br></p>');
  const clearFmt = () => { cmd('removeFormat'); block('p'); };
  const setBlock = (tag) => { if (!active[tag]) block(tag); };
  const toggleFocus = () => {
    setFocus(!focus);
    toast(!focus ? '집중 모드: 위쪽에 마우스를 올리면 메뉴가 보여요 (Esc로 끄기)' : '집중 모드를 껐어요');
  };
  const styleName = active.h1 ? '제목 1' : active.h2 ? '제목 2' : active.blockquote ? '인용' : '일반 텍스트';
  const styleItems = () => [
    { t: '일반 텍스트', k: 'Ctrl+Alt+0', on: styleName === '일반 텍스트', fn: () => setBlock('p') },
    { t: '제목 1', k: 'Ctrl+Alt+1', on: !!active.h1, fn: () => setBlock('h1') },
    { t: '제목 2', k: 'Ctrl+Alt+2', on: !!active.h2, fn: () => setBlock('h2') },
    { t: '인용', on: !!active.blockquote, fn: () => setBlock('blockquote') },
  ];

  // [키, 설명, 실행, 아이콘, 글자, 추가 클래스]
  const TB = [
    ['undo', '실행 취소 (Ctrl+Z)', () => cmd('undo'), 'undo'], ['redo', '다시 실행 (Ctrl+Y)', () => cmd('redo'), 'redo'],
    ['print', '인쇄 (Ctrl+P)', () => window.print(), 'print'], '|', 'style', '|',
    ['bold', '굵게 (Ctrl+B)', () => cmd('bold'), null, 'B'], ['italic', '기울임 (Ctrl+I)', () => cmd('italic'), null, 'I', 't-i'],
    ['underline', '밑줄 (Ctrl+U)', () => cmd('underline'), null, 'U', 't-u'], ['strikeThrough', '취소선', () => cmd('strikeThrough'), null, 'S', 't-s'], '|',
    ['link', '링크 (Ctrl+K)', linkDlg, 'link'], ['img', '이미지', pickImg, 'img'], ['vid', '영상 파일', pickVid, 'vid'],
    ['emb', '유튜브·웹 임베드', () => embedDlg(), 'emb'], ['hr', '장면 전환(＊＊＊)', addHr, 'hr'], '|',
    ['justifyLeft', '왼쪽 정렬', () => cmd('justifyLeft'), 'al'], ['justifyCenter', '가운데 정렬', () => cmd('justifyCenter'), 'ac'],
    ['justifyRight', '오른쪽 정렬', () => cmd('justifyRight'), 'ar'],
    '|',
    ['insertUnorderedList', '글머리 목록', () => cmd('insertUnorderedList'), 'ul'], ['insertOrderedList', '번호 목록', () => cmd('insertOrderedList'), 'ol'], '|',
    ['clear', '서식 지우기', clearFmt, 'clear'], '|',
    ['find', '찾기·바꾸기 (Ctrl+F)', () => openFind(), 'search'],
  ];

  /* ---------- 그림·영상 선택 막대 ---------- */
  const selectFig = (f) => {
    edRef.current?.querySelectorAll('figure.sel').forEach((x) => x.classList.remove('sel'));
    selFig.current = f;
    if (!f) return setMbar(null);
    f.classList.add('sel');
    setMbar({ ...positionAt(f), size: f.dataset.size || 'l', media: !f.classList.contains('emb') });
  };
  const delFig = () => {
    const f = selFig.current;
    if (!f) return;
    const n = f.nextElementSibling;
    f.remove();
    if (n && n.tagName === 'P' && !n.textContent.trim() && !n.querySelector('img')) n.remove();
    selectFig(null);
    changed();
  };
  const captionFig = async () => {
    const f = selFig.current;
    let fc = f.querySelector('figcaption');
    const v = await ask({ title: '설명', input: 'text', label: '이미지·영상 아래 보일 설명', value: fc ? fc.textContent : '', ok: '저장' });
    if (v == null) return;
    if (!v.trim()) fc?.remove();
    else { if (!fc) { fc = document.createElement('figcaption'); f.append(fc); } fc.textContent = v.trim(); }
    changed();
  };

  /* ---------- 단축키 ---------- */
  useEffect(() => {
    const k = (e) => {
      const m = e.metaKey || e.ctrlKey;
      if (m && e.key.toLowerCase() === 's') { e.preventDefault(); dirty.current = true; saveNow(); }
      if (m && !e.altKey && !e.shiftKey && (e.code === 'KeyF' || e.code === 'KeyH')) { e.preventDefault(); openFind(e.code === 'KeyH'); }
      if (m && e.key.toLowerCase() === 'k' && inEd(getSelection().anchorNode)) { e.preventDefault(); linkDlg(); }
      if (m && e.altKey && inEd(getSelection().anchorNode) && ['Digit0', 'Digit1', 'Digit2'].includes(e.code)) {
        e.preventDefault();
        setBlock({ Digit0: 'p', Digit1: 'h1', Digit2: 'h2' }[e.code]);
      }
      if (e.key === 'Escape' && document.body.classList.contains('focus') && !document.querySelector('.dlg')) setFocus(false);
      if (selFig.current && (e.key === 'Delete' || e.key === 'Backspace') && !e.target.closest?.('input,textarea,.dlg')) {
        const s = getSelection();
        if (s.isCollapsed || !inEd(s.anchorNode) || s.toString() === '') { e.preventDefault(); delFig(); }
      }
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  });

  /* ---------- 문서 정보 바꾸기 ---------- */
  const setMeta = (patch) => updateDoc(doc.id, patch).catch(() => {});
  const setGoal = async () => {
    const v = await ask({ title: '목표 글자수', message: '공백 포함 글자수 기준으로 진행률을 보여 줘요. 0이면 목표를 지웁니다.', input: 'number', label: '목표 (자)', value: String(doc.goal || ''), placeholder: '예: 5000', ok: '저장' });
    if (v != null) setMeta({ goal: Math.max(0, parseInt(v, 10) || 0) });
  };

  const goal = doc.goal || 0;
  const pct = goal ? Math.min(100, (counts.all / goal) * 100) : 0;
  const folderName = folders.find((f) => f.id === doc.folder)?.name;

  const moveFolder = async () => {
    let r = await ask({ title: '폴더 옮기기', label: '옮길 폴더', options: [['', '미분류'], ...folders.map((f) => [f.id, f.name]), ['__new', '+ 새 폴더 만들기']], value: folderName ? doc.folder : '', ok: '옮기기' });
    if (r == null) return;
    if (r === '__new') { const f = await createFolder(); if (!f) return; r = f.id; }
    setMeta({ folder: r });
  };
  const onCopy = async () => { try { await navigator.clipboard.writeText(countText(edRef.current).text.trim()); toast('본문을 복사했어요'); } catch { toast('복사하지 못했어요'); } };
  const fileName = () => titleVal.current.trim() || '제목 없음';
  const onTxt = () => {
    const t = titleVal.current.trim();
    saveFile(fileName() + '.txt', (t ? t + '\n\n' : '') + countText(edRef.current).text.replace(/\n{3,}/g, '\n\n').trim() + '\n', 'text/plain');
  };
  const onHtml = () => saveFile(fileName() + '.html',
    `<!DOCTYPE html><html lang="ko"><meta charset="utf-8"><title>${esc(titleVal.current)}</title><style>body{max-width:720px;margin:40px auto;padding:0 20px;font:18px/1.9 system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif}img,video{max-width:100%}hr{border:0;text-align:center}hr::after{content:"* * *"}</style><h1>${esc(titleVal.current)}</h1>${cleanHTML(edRef.current).replace(/<figure class="emb"[^>]*data-url="([^"]*)"[^>]*><\/figure>/g, '<p><a href="$1">$1</a></p>')}</html>`,
    'text/html');
  const onDup = async () => { await saveNow(); dupDoc(doc.id); };
  const onTrash = async () => { setSheet(false); await saveNow(); await setMeta({ trashed: true, trashedAt: Date.now() }); location.hash = 'home'; toast('휴지통으로 옮겼어요'); };

  const MENUS = {
    파일: () => [
      { t: '새 문서', ic: 'doc', fn: () => newDoc(folderName ? 'f:' + doc.folder : 'all') },
      { t: '사본 만들기', ic: 'dup', fn: onDup }, '|',
      { t: '이름 바꾸기', ic: 'edit', fn: () => { titleRef.current.focus(); titleRef.current.select(); } },
      { t: '폴더 옮기기', ic: 'move', fn: moveFolder }, '|',
      { t: '본문 텍스트 복사', ic: 'copy', fn: onCopy },
      { t: '텍스트(.txt)로 내려받기', ic: 'dl', fn: onTxt },
      { t: '웹 문서(.html)로 내려받기', ic: 'dl', fn: onHtml },
      { t: '인쇄', ic: 'print', k: 'Ctrl+P', fn: () => setTimeout(() => window.print(), 50) }, '|',
      { t: '문서 설정', ic: 'gear', fn: () => setSheet(true) },
      { t: '휴지통으로', ic: 'trash', danger: true, fn: onTrash },
    ],
    편집: () => [
      { t: '실행 취소', ic: 'undo', k: 'Ctrl+Z', fn: () => cmd('undo') },
      { t: '다시 실행', ic: 'redo', k: 'Ctrl+Y', fn: () => cmd('redo') }, '|',
      { t: '찾기', ic: 'search', k: 'Ctrl+F', fn: () => openFind() },
      { t: '찾아 바꾸기', ic: 'search', k: 'Ctrl+H', fn: () => openFind(true) }, '|',
      { t: '전체 선택', ic: 'all', k: 'Ctrl+A', fn: () => { restoreRange(); document.execCommand('selectAll'); } },
    ],
    보기: () => [
      { t: '문서 목록', on: prefs.outline, fn: () => setPrefs({ outline: !prefs.outline }) },
      { t: '문단 첫 줄 들여쓰기', on: prefs.indent, fn: () => setPrefs({ indent: !prefs.indent }) }, '|',
      { t: '집중 모드', on: focus, fn: toggleFocus },
    ],
    삽입: () => [
      { t: '이미지', ic: 'img', fn: pickImg }, { t: '영상 파일', ic: 'vid', fn: pickVid },
      { t: '유튜브·웹 임베드', ic: 'emb', fn: () => embedDlg() }, { t: '링크', ic: 'link', k: 'Ctrl+K', fn: linkDlg }, '|',
      { t: '장면 전환(＊＊＊)', ic: 'hr', fn: addHr },
    ],
    서식: () => [
      ...styleItems(), '|',
      { t: '굵게', k: 'Ctrl+B', on: !!active.bold, fn: () => cmd('bold') }, { t: '기울임', k: 'Ctrl+I', on: !!active.italic, fn: () => cmd('italic') },
      { t: '밑줄', k: 'Ctrl+U', on: !!active.underline, fn: () => cmd('underline') }, { t: '취소선', on: !!active.strikeThrough, fn: () => cmd('strikeThrough') }, '|',
      { t: '서식 지우기', ic: 'clear', fn: clearFmt },
    ],
    도구: () => [
      { t: '글자수 보기', ic: 'all', fn: () => setSheet(true) },
      { t: '목표 글자수 정하기', ic: 'flag', fn: setGoal },
    ],
  };
  const openMenu = (name, el) => menu(el, MENUS[name](), { left: true, key: 'mb-' + name });

  return (
    <section id="editor">
      <header id="etop">
        <div className="ebar">
          <button className="ib home-btn" type="button" aria-label="문서 홈" title="문서 홈" onClick={() => { location.hash = 'home'; }}>
            <Icon name="doc" size={32} />
          </button>
          <div className="etitle">
            <div className="trow">
              <button className={'dname' + (title ? '' : ' none')} type="button" title="제목 고치기" onClick={() => titleRef.current.focus()}>{title || '제목 없는 문서'}</button>
              <button className={'ib sm star' + (doc.pinned ? ' on' : '')} type="button" aria-label="즐겨찾기" aria-pressed={!!doc.pinned} title="즐겨찾기"
                onClick={() => setMeta({ pinned: !doc.pinned })}><Icon name="star" /></button>
              <button className="ib sm" type="button" aria-label="폴더 옮기기" title={'폴더: ' + (folderName || '미분류')} onClick={moveFolder}><Icon name="move" /></button>
              <span id="saved" role="status" className={saved.err ? 'err' : ''}>{loading ? '불러오는 중…' : saved.text}</span>
            </div>
            <div id="mb" role="menubar" aria-label="메뉴" onMouseDown={(e) => e.preventDefault()}>
              {Object.keys(MENUS).map((m) => (
                <button key={m} type="button" role="menuitem" aria-haspopup="menu" aria-expanded={popKey === 'mb-' + m} className={popKey === 'mb-' + m ? 'on' : ''}
                  onClick={(e) => openMenu(m, e.currentTarget)}
                  onMouseEnter={(e) => popKey?.startsWith('mb-') && popKey !== 'mb-' + m && openMenu(m, e.currentTarget)}>{m}</button>
              ))}
            </div>
          </div>
          <SyncButton sync={sync} />
          <button className="ib" type="button" aria-label="집중 모드" title="집중 모드" onClick={toggleFocus}><Icon name="focus" /></button>
          <button className="ib" type="button" aria-label="문서 설정" title="문서 설정" onClick={() => setSheet(true)}><Icon name="gear" /></button>
        </div>
        <div id="tb" role="toolbar" aria-label="서식" onMouseDown={(e) => e.target.closest('button') && e.preventDefault()}>
          {TB.map((t, i) =>
            t === '|' ? <span key={i} className="sep" />
            : t === 'style' ? (
              <span key={t} className="styles" role="group" aria-label="문단 스타일">
                {styleItems().map((s) => (
                  <button key={s.t} type="button" className={s.on ? 'on' : ''} aria-pressed={s.on} title={s.k ? `${s.t} (${s.k})` : s.t} onClick={s.fn}>
                    {s.t === '일반 텍스트' ? '일반' : s.t}
                  </button>
                ))}
              </span>
            ) : (
              <button key={t[0]} className={`ib ${t[5] || ''} ${active[t[0]] ? 'on' : ''}`} type="button" title={t[1]} aria-label={t[1]} onClick={t[2]}>
                {t[3] ? <Icon name={t[3]} /> : t[4]}
              </button>
            ))}
        </div>
        {find && <FindBar edRef={edRef} open={find} onChanged={changed} toast={toast} onClose={() => setFind(null)} />}
      </header>

      <div id="work" className={prefs.outline ? 'ol' : ''}>
        {prefs.outline && (
          <nav id="outline" aria-label="문서 목록">
            <div className="hd"><h2>문서 목록</h2>
              <button className="ib sm" type="button" aria-label="목록 닫기" title="목록 닫기" onClick={() => setPrefs({ outline: false })}><Icon name="x" /></button></div>
            {docGroups.map((g) => (
              <div key={g.id || 'none'} className="dgrp">
                {docGroups.length > 1 || g.id ? <h3><Icon name={g.id ? 'folder' : 'inbox'} size={15} />{g.name}</h3> : null}
                {g.docs.map((d) => (
                  <a key={d.id} href={'#doc-' + d.id} className={(d.id === doc.id ? 'on' : '') + (d.title ? '' : ' none')} aria-current={d.id === doc.id ? 'page' : undefined}
                    title={d.title || '제목 없음'}>
                    {d.id === doc.id ? (title || '제목 없음') : (d.title || '제목 없음')}
                  </a>
                ))}
              </div>
            ))}
          </nav>
        )}
      <div id="paperwrap">
        <article id="paper" ref={paperRef}>
          <textarea id="title" ref={titleRef} rows={1} placeholder="제목" aria-label="제목" value={title} maxLength={200}
            onChange={(e) => { const v = e.target.value.replace(/\n/g, ' '); setTitle(v); titleVal.current = v; markDirty(); }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
              e.preventDefault(); // 제목에서 Enter를 누르면 본문 첫 줄로
              edRef.current.focus();
              const r = document.createRange();
              r.selectNodeContents(edRef.current.firstElementChild || edRef.current);
              r.collapse(true);
              const s = getSelection(); s.removeAllRanges(); s.addRange(r);
            }} />
          <div id="ed" ref={edRef} className={prefs.indent ? 'indent' : ''}
            contentEditable={!loading} suppressContentEditableWarning spellCheck={false} aria-label="본문"
            onInput={changed}
            onFocus={() => {
              const ed = edRef.current;
              if (!ed.firstElementChild && !ed.textContent) {
                ed.innerHTML = '<p><br></p>';
                const r = document.createRange(); r.setStart(ed.firstChild, 0); r.collapse(true);
                const s = getSelection(); s.removeAllRanges(); s.addRange(r);
              }
            }}
            onClick={(e) => { const f = e.target.closest('figure'); if (e.target.closest('a') && f) return; selectFig(f && inEd(f) ? f : null); }}
            onPaste={(e) => {
              const cd = e.clipboardData;
              if (!cd) return;
              const imgs = [...cd.files].filter((f) => f.type.startsWith('image/'));
              if (imgs.length) { e.preventDefault(); keepRange(); addImages(imgs); return; }
              const t = cd.getData('text/plain');
              if (t == null) return;
              e.preventDefault();
              const url = t.trim();
              if (/^https:\/\/\S+$/.test(url) && parseEmbed(url).kind !== 'link') { keepRange(); embedDlg(url); return; }
              // 서식이 있으면 문단·제목·인용·목록·링크·굵게 등과 정렬만 남겨서 넣음 (Ctrl+Shift+V는 글자만)
              const html = cd.getData('text/html');
              const rich = html ? pasteHTML(html) : '';
              if (rich) { document.execCommand('insertHTML', false, rich); hydrate(edRef.current); changed(); return; }
              if (!t.includes('\n')) document.execCommand('insertText', false, t);
              else document.execCommand('insertHTML', false, t.replace(/\r\n?/g, '\n').split('\n').map((l) => `<p>${l ? esc(l) : '<br>'}</p>`).join(''));
              changed();
            }}
            onDrop={(e) => {
              const fs = [...(e.dataTransfer?.files || [])].filter((f) => f.type.startsWith('image/'));
              if (fs.length) { e.preventDefault(); keepRange(); addImages(fs); }
            }} />

          {mbar && (
            <div id="mbar" ref={(el) => {
              if (!el) return;
              el.style.top = Math.max(4, mbar.top - el.offsetHeight - 8) + 'px';
              el.style.left = Math.max(4, Math.min(mbar.left - el.offsetWidth / 2, mbar.max - el.offsetWidth - 4)) + 'px';
            }} onMouseDown={(e) => e.preventDefault()}>
              {mbar.media && [['s', '작게'], ['m', '중간'], ['l', '크게']].map(([k, t]) => (
                <button key={k} type="button" className={mbar.size === k ? 'on' : ''}
                  onClick={() => { selFig.current.dataset.size = k; changed(); selectFig(selFig.current); }}>{t}</button>
              ))}
              {mbar.media && <button type="button" onClick={captionFig}>설명</button>}
              <button type="button" onClick={delFig}>삭제</button>
            </div>
          )}
          {ltip && (
            <div id="ltip" style={{ top: ltip.top, left: Math.max(4, Math.min(ltip.left, ltip.max - 260)) }} onMouseDown={(e) => e.preventDefault()}>
              <span>{ltip.href}</span>
              {/^https?:/.test(ltip.href) && <a href={ltip.href} target="_blank" rel="noopener noreferrer" style={{ color: 'inherit', padding: '0 10px' }}>열기</a>}
              <button type="button" onClick={async () => {
                const a = linkEl.current;
                const v = await ask({ title: '링크 수정', input: 'url', label: '주소', value: a.getAttribute('href'), ok: '저장' });
                if (v && /^https?:\/\//.test(v.trim())) { a.setAttribute('href', v.trim()); changed(); linkTip(); }
              }}>수정</button>
              <button type="button" onClick={() => {
                const r = document.createRange(); r.selectNodeContents(linkEl.current);
                const s = getSelection(); s.removeAllRanges(); s.addRange(r);
                document.execCommand('unlink'); setLtip(null); changed();
              }}>해제</button>
            </div>
          )}
        </article>
      </div>
      </div>

      <footer id="sbar">
        <div className="in">
          <span className="n"><b>{fmt(counts.all)}</b><span>자 공백 포함</span></span>
          <span className="n"><b>{fmt(counts.ns)}</b><span>자 공백 제외</span></span>
          <span className="n"><b>{fmt(counts.ms)}</b><span>매 원고지<span className="lg">(200자)</span></span></span>
          {selCount > 0 && <span id="selc">선택 {fmt(selCount)}자</span>}
          <span className="goal" role="button" tabIndex={0} onClick={setGoal} onKeyDown={(e) => e.key === 'Enter' && setGoal()}>
            <span>{goal ? `목표 ${fmt(goal)}자 중 ${Math.floor(pct)}%` : '목표 글자수 정하기'}</span>
            <i><u style={{ width: pct + '%' }} /></i>
          </span>
        </div>
      </footer>

      {sheet && (
        <Sheet doc={doc} folders={folders} counts={counts} prefs={prefs} setPrefs={setPrefs} onClose={() => setSheet(false)}
          setMeta={setMeta} createFolder={createFolder}
          onCopy={onCopy} onTxt={onTxt} onHtml={onHtml} onDup={onDup} onTrash={onTrash}
        />
      )}

      <input ref={imgRef} type="file" accept="image/*" multiple hidden
        onChange={(e) => { const fs = [...e.target.files]; e.target.value = ''; if (fs.length) addImages(fs); }} />
      <input ref={vidRef} type="file" accept="video/mp4,video/webm,video/quicktime,video/*" hidden
        onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) addVideo(f); }} />
    </section>
  );
}

function Sheet({ doc, folders, counts, prefs, setPrefs, onClose, setMeta, createFolder, onCopy, onTxt, onHtml, onDup, onTrash }) {
  const [memo, setMemo] = useState(doc.memo || '');
  const memoT = useRef();
  return (
    <>
      <div style={{ position: 'fixed', inset: 0, zIndex: 30, background: '#0004' }} onClick={onClose} />
      <aside id="sheet">
        <div className="hd"><h2>문서 설정</h2><button className="ib" type="button" aria-label="닫기" onClick={onClose}><Icon name="x" /></button></div>
        <h4>글자수</h4>
        <div className="stat">
          {[['공백 포함', counts.all, '자'], ['공백 제외', counts.ns, '자'], ['원고지(200자)', counts.ms, '매'], ['어절', counts.words, '개'], ['문단', counts.paras, '개']].map(([a, b, c]) => (
            <span key={a} style={{ display: 'contents' }}><span>{a}</span><b>{fmt(b)}{c}</b></span>
          ))}
        </div>
        <h4>정리</h4>
        <label style={{ fontSize: 14 }} htmlFor="s-folder">작품 폴더</label>
        <select id="s-folder" value={doc.folder || ''} onChange={async (e) => {
          let v = e.target.value;
          if (v === '__new') { const f = await createFolder(); if (!f) return; v = f.id; }
          setMeta({ folder: v });
        }}>
          {[['', '미분류'], ...folders.map((f) => [f.id, f.name]), ['__new', '+ 새 폴더 만들기']].map(([k, t]) => <option key={k} value={k}>{t}</option>)}
        </select>
        <label style={{ fontSize: 14, marginTop: 10, display: 'block' }} htmlFor="s-memo">메모 (검색에 포함)</label>
        <textarea id="s-memo" rows={3} placeholder="등장인물, 줄거리 메모 등" value={memo} onChange={(e) => {
          const v = e.target.value.slice(0, 2000);
          setMemo(v);
          clearTimeout(memoT.current);
          memoT.current = setTimeout(() => setMeta({ memo: v }), 700);
        }} />
        <h4>보기</h4>
        <label style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 10, fontSize: 15, minHeight: 44 }}>
          <input type="checkbox" checked={prefs.indent} onChange={(e) => setPrefs({ indent: e.target.checked })} style={{ width: 20, height: 20 }} />
          문단 첫 줄 들여쓰기
        </label>
        <h4>내보내기</h4>
        <div className="acts">
          <button className="btn" type="button" onClick={onCopy}><Icon name="copy" />본문 텍스트 복사</button>
          <button className="btn" type="button" onClick={onTxt}><Icon name="dl" />텍스트(.txt)로 내려받기</button>
          <button className="btn" type="button" onClick={onHtml}><Icon name="dl" />웹 문서(.html)로 내려받기</button>
          <button className="btn" type="button" onClick={onDup}><Icon name="dup" />사본 만들기</button>
          <button className="btn" type="button" onClick={onTrash} style={{ color: '#c0392b' }}><Icon name="trash" />휴지통으로</button>
        </div>
      </aside>
    </>
  );
}
