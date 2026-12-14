import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Icon from './Icon.jsx';

// 대화상자(ask), 팝업 메뉴(menu), 알림(toast)을 앱 어디서나 부를 수 있게 하는 컨텍스트
const UICtx = createContext(null);
export const useUI = () => useContext(UICtx);

export function UIProvider({ children }) {
  const [dlg, setDlg] = useState(null);
  const [pop, setPop] = useState(null);
  const [toastMsg, setToastMsg] = useState('');
  const tRef = useRef();

  const ask = useCallback((opts) => new Promise((resolve) => setDlg({ ...opts, resolve })), []);
  const menu = useCallback((anchor, items) => setPop({ rect: anchor.getBoundingClientRect(), items }), []);
  const toast = useCallback((msg, ms = 2400) => {
    setToastMsg(msg);
    clearTimeout(tRef.current);
    tRef.current = setTimeout(() => setToastMsg(''), ms);
  }, []);

  return (
    <UICtx.Provider value={{ ask, menu, toast }}>
      {children}
      {dlg && <Dialog key={dlg.title} {...dlg} onDone={(v) => { setDlg(null); dlg.resolve(v); }} />}
      {pop && <PopMenu {...pop} onClose={() => setPop(null)} />}
      {toastMsg && <div id="toast" role="status">{toastMsg}</div>}
    </UICtx.Provider>
  );
}

function Dialog({ title, message, input, options, label, value, placeholder, ok, danger, onDone }) {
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
          <button className="btn" type="button" onClick={() => onDone(null)}>취소</button>
          <button className={'btn ' + (danger ? 'danger' : 'pri')} type="submit" ref={hasField ? undefined : ref}>{ok || '확인'}</button>
        </div>
      </form>
    </div>
  );
}

function PopMenu({ rect, items, onClose }) {
  const ref = useRef();
  const [pos, setPos] = useState({ left: -999, top: -999 });
  useLayoutEffect(() => {
    const w = ref.current.offsetWidth, h = ref.current.offsetHeight;
    setPos({
      left: Math.max(8, Math.min(rect.right - w, innerWidth - w - 8)),
      top: rect.bottom + h + 8 > innerHeight ? Math.max(8, rect.top - h - 4) : rect.bottom + 4,
    });
  }, [rect]);
  useEffect(() => {
    const out = (e) => !ref.current?.contains(e.target) && onClose();
    const t = setTimeout(() => document.addEventListener('pointerdown', out), 0);
    return () => { clearTimeout(t); document.removeEventListener('pointerdown', out); };
  }, [onClose]);
  return (
    <div className="pop" ref={ref} style={pos}>
      {items.map((it) => (
        <button key={it.t} type="button" className={it.danger ? 'd' : ''} onClick={() => { onClose(); it.fn(); }}>
          <Icon name={it.ic} />{it.t}
        </button>
      ))}
    </div>
  );
}
