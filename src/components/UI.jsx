import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';

// 대화상자(ask), 팝업 메뉴(menu), 알림(toast)을 앱 어디서나 부를 수 있게 하는 컨텍스트
const UICtx = createContext(null);
export const ALT = Symbol('alt'); // 대화상자의 보조 버튼(alt)을 눌렀을 때 ask가 돌려주는 값
export const useUI = () => useContext(UICtx);

export function UIProvider({ children }) {
  const [dlg, setDlg] = useState(null);
  const [pop, setPop] = useState(null);
  const [toastMsg, setToastMsg] = useState('');
  const tRef = useRef();

  const ask = useCallback((opts) => new Promise((resolve) => setDlg({ ...opts, resolve })), []);
  // 같은 버튼을 다시 누르면 닫힘. opts.left: 버튼 왼쪽에 맞춤, opts.key: 열린 메뉴 구분용
  const menu = useCallback((anchor, items, opts = {}) =>
    setPop((o) => (o?.anchor === anchor ? null : { anchor, rect: anchor.getBoundingClientRect(), items, left: opts.left, id: opts.key })), []);
  const toast = useCallback((msg, ms = 2400) => {
    setToastMsg(msg);
    clearTimeout(tRef.current);
    tRef.current = setTimeout(() => setToastMsg(''), ms);
  }, []);

  return (
    <UICtx.Provider value={{ ask, menu, popKey: pop?.id, toast }}>
      {children}
      {dlg && <Dialog key={dlg.title} {...dlg} onDone={(v) => { setDlg(null); dlg.resolve(v); }} />}
      {pop && <PopMenu {...pop} onClose={() => setPop(null)} />}
      {toastMsg && <div id="toast" role="status">{toastMsg}</div>}
    </UICtx.Provider>
  );
}

function Dialog({ title, message, input, options, label, value, placeholder, ok, alt, danger, onDone }) {
  const [v, setV] = useState(value ?? '');
  const ref = useRef();
  useEffect(() => {
    const t = setTimeout(() => ref.current?.focus(), 30);
    const k = (e) => e.key === 'Escape' && onDone(null);
    document.addEventListener('keydown', k);
    return () => { clearTimeout(t); document.removeEventListener('keydown', k); };
  }, [onDone]);
  const hasField = !!(input || options);
  return (
    <div className="scrim" onClick={(e) => e.target === e.currentTarget && onDone(null)}>
      <form className="dlg" role="dialog" aria-modal="true" onSubmit={(e) => { e.preventDefault(); onDone(hasField ? v : true); }}>
        <h2>{title}</h2>
        {message && <p>{message}</p>}
        {options ? (
          <>
            <label htmlFor="dlg-i">{label}</label>
            <select id="dlg-i" ref={ref} value={v} onChange={(e) => setV(e.target.value)}>
              {options.map(([k, t]) => <option key={k} value={k}>{t}</option>)}
            </select>
          </>
        ) : input ? (
          <>
            <label htmlFor="dlg-i">{label}</label>
            <input id="dlg-i" ref={ref} type={input} value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)}
              {...(input === 'number' ? { inputMode: 'numeric', min: 0 } : {})} />
          </>
        ) : null}
        <div className="row">
          {alt && <button className="btn alt" type="button" onClick={() => onDone(ALT)}>{alt}</button>}
          <button className="btn" type="button" onClick={() => onDone(null)}>취소</button>
          <button className={'btn ' + (danger ? 'danger' : 'pri')} type="submit" ref={hasField ? undefined : ref}>{ok || '확인'}</button>
        </div>
      </form>
    </div>
  );
}

function PopMenu({ anchor, rect, items, left, onClose }) {
  const ref = useRef();
  const [pos, setPos] = useState({ left: -999, top: -999 });
  useLayoutEffect(() => {
    const w = ref.current.offsetWidth, h = ref.current.offsetHeight;
    setPos({
      left: Math.max(8, Math.min(left ? rect.left : rect.right - w, innerWidth - w - 8)),
      top: rect.bottom + h + 8 > innerHeight ? Math.max(8, rect.top - h - 4) : rect.bottom + 4,
    });
  }, [rect, left]);
  useEffect(() => {
    const out = (e) => !ref.current?.contains(e.target) && !anchor.contains(e.target) && onClose();
    const key = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (ref.current.contains(document.activeElement)) anchor.focus();
        onClose();
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      e.preventDefault();
      const bs = [...ref.current.querySelectorAll('button')], i = bs.indexOf(document.activeElement);
      bs[e.key === 'ArrowDown' ? (i + 1) % bs.length : (i <= 0 ? bs.length : i) - 1].focus();
    };
    document.addEventListener('keydown', key, true);
    const t = setTimeout(() => document.addEventListener('pointerdown', out), 0);
    return () => { clearTimeout(t); document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', key, true); };
  }, [anchor, onClose]);
  return (
    <div className="pop" role="menu" ref={ref} style={pos} onMouseDown={(e) => e.preventDefault()}>
      {items.map((it, i) => it === '|' ? <hr key={i} /> : (
        <button key={it.t} type="button" role="menuitem" className={it.danger ? 'd' : ''} onClick={() => { onClose(); it.fn(); }}>
          <Icon name={'on' in it ? (it.on ? 'check' : '') : it.ic} /><span>{it.t}</span>{it.k && <kbd>{it.k}</kbd>}
        </button>
      ))}
    </div>
  );
}
