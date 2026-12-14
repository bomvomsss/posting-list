import { useMemo, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import { useUI } from './UI.jsx';
import { LS, STATUS, fmt, when } from '../lib/util.js';

export default function Home({ docs, folders, loaded, notice, actions }) {
  const { ask, menu } = useUI();
  const [view, setViewState] = useState(() => LS.get('view', 'all'));
  const [q, setQ] = useState('');
  const [sort, setSort] = useState(() => LS.get('sort', 'upd'));
  const [mode, setMode] = useState(() => LS.get('mode', 'grid'));
  const impRef = useRef();

  const folderName = (id) => folders.find((f) => f.id === id)?.name || '';
  const setView = (v) => { setViewState(v); LS.set('view', v); window.scrollTo(0, 0); };

  const live = docs.filter((d) => !d.trashed && !d.fresh);
  const cnt = (fn) => live.filter(fn).length;
  const items = [
    { id: 'all', name: '모든 글', ic: 'all', n: live.length },
    { id: 'star', name: '즐겨찾기', ic: 'star', n: cnt((d) => d.pinned) },
    { id: 'none', name: '미분류', ic: 'inbox', n: cnt((d) => !d.folder || !folderName(d.folder)) },
  ];
  const fItems = [...folders]
    .sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name, 'ko'))
    .map((f) => ({ id: 'f:' + f.id, name: f.name, ic: 'folder', n: cnt((d) => d.folder === f.id) }));
  const trash = { id: 'trash', name: '휴지통', ic: 'trash', n: docs.filter((d) => d.trashed).length };
  const cur = [...items, ...fItems, trash].find((i) => i.id === view) || items[0];
  const v = cur.id;

  const list = useMemo(() => {
    let a = v === 'trash' ? docs.filter((d) => d.trashed) : live;
    if (v === 'star') a = a.filter((d) => d.pinned);
    else if (v === 'none') a = a.filter((d) => !d.folder || !folderName(d.folder));
    else if (v.startsWith('f:')) a = a.filter((d) => d.folder === v.slice(2));
    const s = q.trim().toLowerCase();
    if (s) a = a.filter((d) => `${d.title || ''} ${d.excerpt || ''} ${d.memo || ''}`.toLowerCase().includes(s));
    a = [...a].sort((x, y) =>
      sort === 'title' ? (x.title || '￿').localeCompare(y.title || '￿', 'ko')
      : sort === 'len' ? (y.chars || 0) - (x.chars || 0)
      : sort === 'new' ? y.created - x.created
      : y.updated - x.updated);
    if (v !== 'trash' && sort === 'upd') a.sort((x, y) => (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0));
    return a;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, folders, v, q, sort]);

  const sub = !loaded ? '서재를 불러오는 중…'
    : v === 'trash' ? '휴지통의 글은 직접 지우기 전까지 남아 있어요'
    : v.startsWith('f:') ? `${cur.n}편 · ${fmt(live.filter((d) => d.folder === v.slice(2)).reduce((s, d) => s + (d.chars || 0), 0))}자`
    : `${live.length}편 · 모두 ${fmt(live.reduce((s, d) => s + (d.chars || 0), 0))}자`;

  const open = (d) => { location.hash = 'doc-' + d.id; };
  const newDoc = () => actions.newDoc(v);

  const moveDoc = async (d) => {
    const r = await ask({ title: '폴더 옮기기', label: '옮길 폴더', options: [['', '미분류'], ...folders.map((f) => [f.id, f.name]), ['__new', '+ 새 폴더 만들기']], value: d.folder || '', ok: '옮기기' });
    if (r == null) return;
    let fid = r;
    if (r === '__new') { const f = await actions.createFolder(); if (!f) return; fid = f.id; }
    actions.updateDoc(d.id, { folder: fid }).catch(() => {});
  };
  const statusDoc = async (d) => {
    const r = await ask({ title: '진행 상태', label: '상태', options: Object.entries(STATUS), value: d.status || 'draft', ok: '바꾸기' });
    if (r != null) actions.updateDoc(d.id, { status: r }).catch(() => {});
  };
  const docMenu = (d, anchor) => {
    if (d.trashed)
      return menu(anchor, [
        { t: '되살리기', ic: 'restore', fn: () => actions.trashDoc(d.id, false) },
        { t: '영구 삭제', ic: 'trash', danger: true, fn: async () => {
          if (await ask({ title: '영구 삭제할까요?', message: `「${d.title || '제목 없음'}」을(를) 되돌릴 수 없게 지웁니다.`, ok: '영구 삭제', danger: true })) actions.purgeDoc(d.id);
        } },
      ]);
    menu(anchor, [
      { t: '열기', ic: 'edit', fn: () => open(d) },
      { t: '폴더 옮기기', ic: 'move', fn: () => moveDoc(d) },
      { t: '진행 상태 바꾸기', ic: 'flag', fn: () => statusDoc(d) },
      { t: '사본 만들기', ic: 'dup', fn: () => actions.dupDoc(d.id) },
      { t: '휴지통으로', ic: 'trash', danger: true, fn: () => actions.trashDoc(d.id) },
    ]);
  };
  const folderMenu = (fid, anchor) =>
    menu(anchor, [
      { t: '이름 바꾸기', ic: 'edit', fn: () => actions.renameFolder(fid) },
      { t: '폴더 삭제', ic: 'trash', danger: true, fn: async () => { if (await actions.deleteFolder(fid) && view === 'f:' + fid) setView('all'); } },
    ]);
  const backupMenu = (anchor) =>
    menu(anchor, [
      { t: '전체 백업 내려받기', ic: 'dl', fn: actions.exportAll },
      { t: '백업 불러오기', ic: 'restore', fn: () => impRef.current.click() },
    ]);
  const emptyTrash = async () => {
    const t = docs.filter((d) => d.trashed);
    if (t.length && (await ask({ title: '휴지통을 비울까요?', message: `${t.length}편의 글을 되돌릴 수 없게 지웁니다.`, ok: '모두 삭제', danger: true })))
      for (const d of t) await actions.purgeDoc(d.id);
  };

  const Nv = ({ i }) => (
    <button className={'nv' + (v === i.id ? ' on' : '')} type="button" onClick={() => setView(i.id)}
      onContextMenu={i.id.startsWith('f:') ? (e) => { e.preventDefault(); folderMenu(i.id.slice(2), e.currentTarget); } : undefined}>
      <Icon name={i.ic} /><b>{i.name}</b><small>{i.n}</small>
    </button>
  );
  const Chip = ({ i }) => (
    <button className={v === i.id ? 'on' : ''} type="button" onClick={() => setView(i.id)}>{i.name} {i.n}</button>
  );

  return (
    <section id="home">
      <aside id="side">
        <div className="brand">글<i>방</i></div>
        <div className="tag">나만의 집필실</div>
        <nav className="nav">
          {items.map((i) => <Nv key={i.id} i={i} />)}
          <h3>작품 폴더<button type="button" onClick={actions.createFolder}>+ 새 폴더</button></h3>
          {fItems.length ? fItems.map((i) => <Nv key={i.id} i={i} />)
            : <span style={{ fontSize: 13, color: 'var(--side-mute)', padding: '4px 10px' }}>작품별로 폴더를 만들어 보세요</span>}
          <h3 />
          <Nv i={trash} />
        </nav>
        <div className="side-foot">
          <button type="button" onClick={actions.exportAll}>전체 백업 내려받기</button>
          <button type="button" onClick={() => impRef.current.click()}>백업 불러오기</button>
          <span>이 브라우저에 저장돼요 · 가끔 백업해 두세요</span>
        </div>
      </aside>

      <div id="main">
        <div className="mhead">
          <div>
            <div className="brand mbrand" style={{ display: 'none', fontSize: 22, margin: '0 0 10px' }}>글<i>방</i></div>
            <h1>{cur.name}</h1>
            {v.startsWith('f:') && (
              <button className="btn" type="button" style={{ minHeight: 36, marginTop: 8, fontSize: 14 }} onClick={(e) => folderMenu(v.slice(2), e.currentTarget)}>
                폴더 이름 바꾸기·삭제
              </button>
            )}
            <p>{sub}</p>
          </div>
          <button className="btn pri" id="newbtn" type="button" onClick={newDoc}><Icon name="plus" />새 글 쓰기</button>
        </div>

        <div id="chips">
          {[...items, ...fItems].map((i) => <Chip key={i.id} i={i} />)}
          <button type="button" onClick={actions.createFolder}>+ 폴더</button>
          <Chip i={trash} />
          <button type="button" onClick={(e) => backupMenu(e.currentTarget)}>백업</button>
        </div>

        {notice && <div className="banner">{notice}</div>}

        <div className="tools">
          <label className="srch">
            <Icon name="search" />
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="제목, 내용 첫머리, 메모 검색" aria-label="검색" />
          </label>
          <select value={sort} onChange={(e) => { setSort(e.target.value); LS.set('sort', e.target.value); }} aria-label="정렬">
            <option value="upd">최근 수정순</option>
            <option value="new">최근 만든순</option>
            <option value="title">제목순</option>
            <option value="len">글자 많은순</option>
          </select>
          <button className="ib" type="button" aria-label="보기 방식 바꾸기" title="목록/카드 보기"
            onClick={() => { const m = mode === 'grid' ? 'list' : 'grid'; setMode(m); LS.set('mode', m); }}>
            <Icon name={mode === 'grid' ? 'list' : 'grid'} />
          </button>
        </div>

        <div id="grid" className={mode === 'list' ? 'list' : ''}>
          {loaded && v === 'trash' && list.length > 0 && (
            <div style={{ gridColumn: '1/-1', marginBottom: 6 }}>
              <button className="btn" type="button" onClick={emptyTrash}><Icon name="trash" />휴지통 비우기</button>
            </div>
          )}
          {loaded && !list.length && (
            <>
              <div className="empty">
                <b>{q ? '찾는 글이 없어요' : v === 'trash' ? '휴지통이 비어 있어요' : '아직 글이 없어요'}</b>
                {q ? '다른 낱말로 찾아보세요.' : v === 'trash' ? '' : '새 글 쓰기로 첫 원고를 시작하세요.'}
              </div>
              {v !== 'trash' && !q && (
                <div style={{ gridColumn: '1/-1', textAlign: 'center' }}>
                  <button className="btn pri" type="button" onClick={newDoc}><Icon name="edit" />새 글 쓰기</button>
                </div>
              )}
            </>
          )}
          {loaded && list.map((d) => {
            const fn = folderName(d.folder);
            return (
              <div key={d.id} className="card" tabIndex={0} role="link"
                onClick={(e) => { if (e.target.closest('button')) return; d.trashed ? docMenu(d, e.currentTarget.querySelector('.more')) : open(d); }}
                onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && e.currentTarget.click()}>
                <h2 className={d.title ? '' : 'untitled'}>{d.title || '제목 없음'}</h2>
                <p className="ex">{d.excerpt}</p>
                <div className="meta">
                  <span className={'badge s-' + (d.status || 'draft')}>{STATUS[d.status] || '초안'}</span>
                  {fn && <span className="fchip"><Icon name="folder" size={14} />{fn}</span>}
                  <span>{fmt(d.chars)}자</span>
                  <span>{when(d.updated)}</span>
                </div>
                <div className="cact">
                  {v !== 'trash' && (
                    <button className={'ib star' + (d.pinned ? ' on' : '')} type="button" aria-label="즐겨찾기" title="즐겨찾기"
                      onClick={() => actions.updateDoc(d.id, { pinned: !d.pinned }).catch(() => {})}>
                      <Icon name="star" />
                    </button>
                  )}
                  <button className="ib more" type="button" aria-label="더 보기" onClick={(e) => docMenu(d, e.currentTarget)}><Icon name="more" /></button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <button id="fab" type="button" aria-label="새 글 쓰기" onClick={newDoc}><Icon name="plus" size={26} /></button>
      <input ref={impRef} type="file" accept="application/json,.json" hidden
        onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) actions.importAll(f); }} />
    </section>
  );
}
