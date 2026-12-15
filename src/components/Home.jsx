import { useMemo, useRef, useState } from 'react';
import Icon from './Icon.jsx';
import SyncButton from './SyncButton.jsx';
import { useUI } from './UI.jsx';
import { LS, fmt, when } from '../lib/util.js';

export default function Home({ docs, folders, loaded, notice, sync, actions }) {
  const { ask, menu } = useUI();
  const [view, setViewState] = useState(() => LS.get('view', 'all'));
  const [q, setQ] = useState('');
  const [sort, setSort] = useState(() => { const s = LS.get('sort', 'upd'); return s === 'len' ? 'upd' : s; }); // 'len'은 없어진 정렬
  const [mode, setMode] = useState(() => LS.get('mode', 'grid'));
  const [side, setSide] = useState(() => LS.get('side', true));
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
      : sort === 'new' ? y.created - x.created
      : y.updated - x.updated);
    if (v !== 'trash' && sort === 'upd') a.sort((x, y) => (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0));
    return a;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docs, folders, v, q, sort]);

  const grouped = v === 'all' || v === 'star';
  const groups = grouped
    ? [...fItems.map((f) => ({ id: f.id, name: f.name, docs: list.filter((d) => 'f:' + d.folder === f.id) })),
      { id: 'none', name: '미분류', docs: list.filter((d) => !d.folder || !folderName(d.folder)) }].filter((g) => g.docs.length)
    : [];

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
      { t: '사본 만들기', ic: 'dup', fn: () => actions.dupDoc(d.id) },
      { t: '휴지통으로', ic: 'trash', danger: true, fn: () => actions.trashDoc(d.id) },
    ]);
  };
  // 폴더 순서 바꾸기
  const fIds = fItems.map((f) => f.id.slice(2));
  const moveFolderTo = (fid, to) => {
    const ids = fIds.filter((x) => x !== fid);
    ids.splice(Math.max(0, Math.min(to, ids.length)), 0, fid);
    if (ids.join() !== fIds.join()) actions.reorderFolders(ids);
  };
  const sortFoldersByName = () => actions.reorderFolders([...folders].sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true })).map((f) => f.id));
  const folderMenu = (fid, anchor) => {
    const i = fIds.indexOf(fid), last = fIds.length - 1;
    menu(anchor, [
      ...(i > 0 ? [{ t: '맨 위로', ic: 'up', fn: () => moveFolderTo(fid, 0) }, { t: '위로 옮기기', ic: 'up', fn: () => moveFolderTo(fid, i - 1) }] : []),
      ...(i < last ? [{ t: '아래로 옮기기', ic: 'down', fn: () => moveFolderTo(fid, i + 1) }, { t: '맨 아래로', ic: 'down', fn: () => moveFolderTo(fid, last) }] : []),
      ...(last > 0 ? [{ t: '모든 폴더 이름순 정렬', ic: 'sortaz', fn: sortFoldersByName }, '|'] : []),
      { t: '이름 바꾸기', ic: 'edit', fn: () => actions.renameFolder(fid) },
      { t: '폴더 삭제', ic: 'trash', danger: true, fn: async () => { if (await actions.deleteFolder(fid) && view === 'f:' + fid) setView('all'); } },
    ]);
  };

  // 모든 글 보기에서 접어 둔 폴더 (이 기기에만 기억)
  const [folded, setFolded] = useState(() => new Set(LS.get('folded', [])));
  const toggleFold = (id) => {
    const n = new Set(folded);
    n.has(id) ? n.delete(id) : n.add(id);
    setFolded(n);
    LS.set('folded', [...n]);
  };
  const searching = !!q.trim();

  // 사이드바에서 폴더를 끌어서 순서 바꾸기
  const dragId = useRef(null);
  const [drop, setDrop] = useState(null); // { id, after }
  const dropAt = (e, id) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { id, after: e.clientY > r.top + r.height / 2 };
  };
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

  // 글 카드 하나
  const card = (d) => {
    const fn = folderName(d.folder);
    return (
      <div key={d.id} className="card" tabIndex={0} role="link" aria-label={d.title || '제목 없음'}
        onClick={(e) => { if (e.target.closest('button')) return; d.trashed ? docMenu(d, e.currentTarget.querySelector('.more')) : open(d); }}
        onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && e.currentTarget.click()}>
        <div className="info">
          <h2 className={d.title ? '' : 'untitled'}><Icon name="doc" size={18} /><span>{d.title || '제목 없음'}</span></h2>
          <div className="thumb" aria-hidden="true"><p>{d.excerpt}</p></div>
          <div className="meta">
            {fn && !grouped && <span className="fchip"><Icon name="folder" size={14} />{fn}</span>}
            <span>{fmt(d.chars)}자</span>
            <span>{when(d.updated)}</span>
          </div>
        </div>
        <div className="cact">
          {v !== 'trash' && (
            <button className={'ib star' + (d.pinned ? ' on' : '')} type="button" aria-label="즐겨찾기" aria-pressed={!!d.pinned} title="즐겨찾기"
              onClick={() => actions.updateDoc(d.id, { pinned: !d.pinned }).catch(() => {})}>
              <Icon name="star" />
            </button>
          )}
          <button className="ib more" type="button" aria-label="더 보기" onClick={(e) => docMenu(d, e.currentTarget)}><Icon name="more" /></button>
        </div>
      </div>
    );
  };

  // 컴포넌트로 만들면 렌더마다 새로 생겨 끌기가 끊기므로 함수로 그림
  const nv = (i) => {
    const isF = i.id.startsWith('f:'), fid = i.id.slice(2);
    const dz = drop && drop.id === fid ? (drop.after ? ' drop-a' : ' drop-b') : '';
    return (
      <button key={i.id} className={'nv' + (v === i.id ? ' on' : '') + dz} type="button" onClick={() => setView(i.id)}
        title={isF ? '끌어서 순서 바꾸기 · 오른쪽 클릭으로 메뉴' : undefined}
        onContextMenu={isF ? (e) => { e.preventDefault(); folderMenu(fid, e.currentTarget); } : undefined}
        {...(isF && {
          draggable: true,
          onDragStart: (e) => { dragId.current = fid; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', i.name); },
          onDragOver: (e) => {
            if (!dragId.current) return;
            e.preventDefault();
            const d = dropAt(e, fid);
            if (!drop || drop.id !== d.id || drop.after !== d.after) setDrop(d);
          },
          onDrop: (e) => {
            e.preventDefault();
            const from = dragId.current, d = dropAt(e, fid);
            dragId.current = null; setDrop(null);
            if (!from || from === fid) return;
            const ids = fIds.filter((x) => x !== from);
            moveFolderTo(from, ids.indexOf(fid) + (d.after ? 1 : 0));
          },
          onDragEnd: () => { dragId.current = null; setDrop(null); },
        })}>
        <Icon name={i.ic} /><b>{i.name}</b><small>{i.n}</small>
      </button>
    );
  };
  const Chip = ({ i }) => (
    <button className={v === i.id ? 'on' : ''} type="button" onClick={() => setView(i.id)}>{i.name} {i.n}</button>
  );

  return (
    <section id="home" className={side ? '' : 'noside'}>
      <header id="htop">
        <button className="ib menu-btn" type="button" aria-label="사이드바 열고 닫기" title="사이드바" aria-expanded={side}
          onClick={() => { setSide(!side); LS.set('side', !side); }}><Icon name="all" /></button>
        <div className="brand"><Icon name="doc" size={30} />문서</div>
        <label className="srch">
          <Icon name="search" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="검색" aria-label="제목, 내용 첫머리, 메모 검색" />
        </label>
        <SyncButton sync={sync} />
        <button className="ib" type="button" aria-label="백업" title="백업" onClick={(e) => backupMenu(e.currentTarget)}><Icon name="dl" /></button>
      </header>

      <aside id="side">
        <nav className="nav">
          {items.map(nv)}
          <h3>작품 폴더<button type="button" onClick={actions.createFolder}>+ 새 폴더</button></h3>
          {fItems.length ? fItems.map(nv)
            : <span style={{ fontSize: 13, color: 'var(--side-mute)', padding: '4px 16px' }}>작품별로 폴더를 만들어 보세요</span>}
          <h3 />
          {nv(trash)}
        </nav>
        <div className="side-foot"><span>{sync.user ? '로그인한 다른 기기에서도 이어 쓸 수 있어요' : '이 브라우저에만 저장돼요 · 로그인하면 다른 기기에서도 볼 수 있어요'}</span></div>
      </aside>

      <div id="main">
        {v !== 'trash' && !q && (
          <div id="start">
            <div className="in">
              <h2>새 문서 시작하기</h2>
              <div className="tiles">
                <button type="button" onClick={newDoc}><span className="sheetlet"><Icon name="plus" size={32} /></span><b>빈 문서</b></button>
                {fItems.map((f) => (
                  <button key={f.id} type="button" title={`「${f.name}」 폴더에 새 문서`} onClick={() => actions.newDoc(f.id)}>
                    <span className="sheetlet"><Icon name="folder" size={28} /><Icon name="plus" size={16} /></span><b>{f.name}</b><small>폴더에 새 문서</small>
                  </button>
                ))}
                <button type="button" onClick={actions.createFolder}><span className="sheetlet dashed"><Icon name="folder" size={28} /></span><b>새 작품 폴더</b></button>
              </div>
            </div>
          </div>
        )}

        <div className="in">
          <div id="chips">
            {[...items, ...fItems].map((i) => <Chip key={i.id} i={i} />)}
            <button type="button" onClick={actions.createFolder}>+ 폴더</button>
            <Chip i={trash} />
          </div>

          {notice && <div className="banner">{notice}</div>}

          <div className="mhead">
            <div>
              <h1>{cur.name}</h1>
              <p>{sub}</p>
            </div>
            <div className="tools">
              {v.startsWith('f:') && (
                <button className="ib" type="button" aria-label="폴더 이름 바꾸기·삭제" title="폴더 이름 바꾸기·삭제" onClick={(e) => folderMenu(v.slice(2), e.currentTarget)}><Icon name="edit" /></button>
              )}
              {loaded && v === 'trash' && list.length > 0 && (
                <button className="btn" type="button" onClick={emptyTrash}><Icon name="trash" />휴지통 비우기</button>
              )}
              <select value={sort} onChange={(e) => { setSort(e.target.value); LS.set('sort', e.target.value); }} aria-label="정렬">
                <option value="upd">최근 수정순</option>
                <option value="new">최근 만든순</option>
                <option value="title">제목순</option>
              </select>
              <button className="ib" type="button" aria-label="보기 방식 바꾸기" title={mode === 'grid' ? '목록으로 보기' : '카드로 보기'}
                onClick={() => { const m = mode === 'grid' ? 'list' : 'grid'; setMode(m); LS.set('mode', m); }}>
                <Icon name={mode === 'grid' ? 'list' : 'grid'} />
              </button>
            </div>
          </div>

          {loaded && !list.length && (
            <div className="empty">
              <b>{q ? '찾는 글이 없어요' : v === 'trash' ? '휴지통이 비어 있어요' : '아직 글이 없어요'}</b>
              {q ? '다른 낱말로 찾아보세요.' : v === 'trash' ? '' : '새 문서를 만들어 첫 원고를 시작하세요.'}
            </div>
          )}
          {loaded && grouped && groups.length > 1 && !searching && (
            <div className="gall">
              <button type="button" onClick={() => { const all = groups.every((g) => folded.has(g.id)); const n = all ? new Set() : new Set(groups.map((g) => g.id)); setFolded(n); LS.set('folded', [...n]); }}>
                {groups.every((g) => folded.has(g.id)) ? '모두 펼치기' : '모두 접기'}
              </button>
            </div>
          )}
          {loaded && (grouped ? groups.map((g) => {
            const shut = folded.has(g.id) && !searching; // 검색 중에는 접은 폴더도 펼쳐서 보여 줌
            return (
              <section key={g.id} className={'group' + (shut ? ' shut' : '')} aria-label={g.name}>
                <h3>
                  <button className="ib fold" type="button" aria-expanded={!shut} aria-label={(shut ? '펼치기: ' : '접기: ') + g.name} title={shut ? '펼치기' : '접기'}
                    onClick={() => toggleFold(g.id)}><Icon name="down" size={18} /></button>
                  <button type="button" onClick={() => setView(g.id)} title={g.id === 'none' ? '미분류 글만 보기' : '이 폴더만 보기'}>
                    <Icon name={g.id === 'none' ? 'inbox' : 'folder'} size={18} /><span>{g.name}</span><small>{g.docs.length}</small>
                  </button>
                  {g.id !== 'none' && (
                    <button className="ib gmore" type="button" aria-label={g.name + ' 폴더 메뉴 (순서 바꾸기 등)'} title="순서 바꾸기 · 이름 바꾸기"
                      onClick={(e) => folderMenu(g.id.slice(2), e.currentTarget)}><Icon name="more" size={18} /></button>
                  )}
                </h3>
                {!shut && <div className={'grid' + (mode === 'list' ? ' list' : '')}>{g.docs.map(card)}</div>}
              </section>
            );
          }) : list.length > 0 && <div className={'grid' + (mode === 'list' ? ' list' : '')}>{list.map(card)}</div>)}
        </div>
      </div>

      <button id="fab" type="button" aria-label="새 문서" onClick={newDoc}><Icon name="plus" size={26} /></button>
      <input ref={impRef} type="file" accept="application/json,.json" hidden
        onChange={(e) => { const f = e.target.files[0]; e.target.value = ''; if (f) actions.importAll(f); }} />
    </section>
  );
}
