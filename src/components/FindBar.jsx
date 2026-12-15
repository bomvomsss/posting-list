import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';

// 본문 안의 같은 글자를 모두 찾아 Range 목록으로 돌려줌
// 문단이 바뀌는 곳에는 줄바꿈을 끼워 넣어서 두 문단에 걸친 글자는 찾지 않음
// 그림·임베드 안(편집할 수 없는 곳)은 건너뜀
const BLOCKS = 'p,h1,h2,h3,blockquote,li,div,figure,pre';
function scan(ed, q, cs) {
  if (!ed || !q) return [];
  const nodes = [];
  let flat = '', last = null;
  const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) {
    const p = n.parentElement;
    if (p.closest('[contenteditable="false"]')) continue;
    const b = p.closest(BLOCKS) || ed;
    if (b !== last) { flat += '\n'; last = b; }
    nodes.push({ n, at: flat.length, len: n.nodeValue.length });
    flat += n.nodeValue;
  }
  const hay = cs ? flat : flat.toLowerCase(), nd = cs ? q : q.toLowerCase();
  const res = [];
  let k = 0;
  // off 위치가 들어 있는 글자 노드 (끝 위치는 노드 끝에 붙임)
  const at = (off, end) => {
    while (k < nodes.length - 1 && (end ? off > nodes[k].at + nodes[k].len : off >= nodes[k].at + nodes[k].len)) k++;
    return [nodes[k].n, off - nodes[k].at];
  };
  for (let i = hay.indexOf(nd); i >= 0 && nd; i = hay.indexOf(nd, i + nd.length)) {
    const r = document.createRange();
    r.setStart(...at(i, false));
    r.setEnd(...at(i + nd.length, true));
    res.push(r);
  }
  return res;
}

const hl = typeof CSS !== 'undefined' && CSS.highlights && typeof Highlight !== 'undefined';

// open: { seed: 선택해 둔 글자, replace: 바꾸기 칸도 열지, n: 단축키를 다시 누를 때마다 바뀜 }
export default function FindBar({ edRef, open, onChanged, onClose, toast }) {
  const [q, setQ] = useState(open.seed || '');
  const [r, setR] = useState('');
  const [cs, setCs] = useState(false);
  const [rep, setRep] = useState(!!open.replace);
  const [matches, setMatches] = useState([]);
  const [cur, setCur] = useState(0);
  const qRef = useRef(), busy = useRef(false);

  // 열려 있을 때 Ctrl+F / Ctrl+H를 다시 누르면 선택한 글자로 바꾸고 찾기 칸으로
  useLayoutEffect(() => {
    if (open.seed) setQ(open.seed);
    if (open.replace) setRep(true);
    qRef.current.focus();
    qRef.current.select();
  }, [open]);

  // 찾는 글자가 바뀌거나 본문이 바뀌면 다시 찾음
  const rescan = useCallback(() => {
    if (busy.current) return;
    const m = scan(edRef.current, q, cs);
    setMatches(m);
    setCur((c) => (m.length ? Math.min(c, m.length - 1) : 0));
  }, [edRef, q, cs]);
  useEffect(() => { setCur(0); }, [q, cs]);
  useEffect(() => {
    rescan();
    const ed = edRef.current;
    ed?.addEventListener('input', rescan);
    return () => ed?.removeEventListener('input', rescan);
  }, [rescan, edRef]);

  // 찾은 곳 칠하기 (CSS Highlight: 본문 HTML은 건드리지 않음)
  useEffect(() => {
    if (!hl) return;
    CSS.highlights.set('find', new Highlight(...matches));
    if (matches[cur]) CSS.highlights.set('find-cur', new Highlight(matches[cur]));
    else CSS.highlights.delete('find-cur');
  }, [matches, cur]);
  useEffect(() => () => { if (hl) { CSS.highlights.delete('find'); CSS.highlights.delete('find-cur'); } }, []);

  const show = (m) => {
    if (!m) return;
    const b = m.getBoundingClientRect();
    if (b.top < 160 || b.bottom > innerHeight - 80) window.scrollBy({ top: b.top - innerHeight / 2.5, behavior: 'smooth' });
  };
  const go = (d) => {
    if (!matches.length) return;
    const i = (cur + d + matches.length) % matches.length;
    setCur(i);
    show(matches[i]);
  };
  // 찾는 글자를 바꾸면 첫 번째 찾은 곳으로 화면을 옮김
  const want = useRef(true);
  useEffect(() => { want.current = true; }, [q, cs]);
  useEffect(() => { if (want.current && matches.length) { want.current = false; show(matches[0]); } }, [matches]);

  // 고르기 → 실행 취소가 되도록 편집 명령으로 바꿈
  const put = (m, text) => {
    const ed = edRef.current;
    ed.focus({ preventScroll: true });
    const s = getSelection();
    s.removeAllRanges();
    s.addRange(m);
    if (text) document.execCommand('insertText', false, text);
    else document.execCommand('delete');
  };
  const replaceOne = () => {
    const m = matches[cur];
    if (!m) return;
    put(m, r);
    onChanged();
    qRef.current.focus({ preventScroll: true });
    rescan();
    // 바꾼 뒤에는 다음 것이 같은 번호 자리로 옴
    setTimeout(() => { const n = scan(edRef.current, q, cs); show(n[Math.min(cur, n.length - 1)]); }, 0);
  };
  const replaceAll = () => {
    if (!matches.length) return;
    const n = matches.length;
    busy.current = true;
    try { for (const m of [...matches].reverse()) put(m, r); } finally { busy.current = false; }
    onChanged();
    rescan();
    qRef.current.focus({ preventScroll: true });
    toast(`${n}곳을 바꿨어요`);
  };
  const close = () => {
    const m = matches[cur];
    onClose();
    // 닫으면 마지막으로 본 곳을 본문에서 선택해 둠
    if (m) { const ed = edRef.current; ed.focus({ preventScroll: true }); const s = getSelection(); s.removeAllRanges(); s.addRange(m); }
  };

  const keys = (e, enter) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); enter(e); }
  };

  return (
    <div className="findbar" role="search" aria-label="찾기 및 바꾸기">
      <div className="frow">
        <button className="ib sm" type="button" aria-label={rep ? '바꾸기 닫기' : '바꾸기 열기'} title="바꾸기" aria-expanded={rep} onClick={() => setRep(!rep)}>
          <Icon name="down" size={18} />
        </button>
        <input ref={qRef} type="text" value={q} placeholder="찾기" aria-label="찾을 글자" onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => keys(e, () => go(e.shiftKey ? -1 : 1))} />
        <span className="fcount" aria-live="polite">{q ? (matches.length ? `${cur + 1}/${matches.length}` : '0개') : ''}</span>
        <button className={'ib sm fcase' + (cs ? ' on' : '')} type="button" aria-pressed={cs} title="영문 대소문자 구분" aria-label="영문 대소문자 구분" onClick={() => setCs(!cs)}>Aa</button>
        <button className="ib sm" type="button" aria-label="이전 (Shift+Enter)" title="이전 (Shift+Enter)" disabled={!matches.length} onClick={() => go(-1)}><Icon name="up" size={18} /></button>
        <button className="ib sm" type="button" aria-label="다음 (Enter)" title="다음 (Enter)" disabled={!matches.length} onClick={() => go(1)}><Icon name="down" size={18} /></button>
        <button className="ib sm" type="button" aria-label="닫기 (Esc)" title="닫기 (Esc)" onClick={close}><Icon name="x" size={18} /></button>
      </div>
      {rep && (
        <div className="frow">
          <span className="fpad" />
          <input type="text" value={r} placeholder="바꿀 글자" aria-label="바꿀 글자" onChange={(e) => setR(e.target.value)}
            onKeyDown={(e) => keys(e, replaceOne)} />
          <button className="btn" type="button" disabled={!matches.length} onClick={replaceOne}>바꾸기</button>
          <button className="btn" type="button" disabled={!matches.length} onClick={replaceAll}>모두 바꾸기</button>
        </div>
      )}
    </div>
  );
}
