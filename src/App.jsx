import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Home from './components/Home.jsx';
import Editor from './components/Editor.jsx';
import { useUI } from './components/UI.jsx';
import { idbBackend, memBackend, queue } from './lib/storage.js';
import { noteDelete } from './lib/sync.js';
import { useSync } from './lib/useSync.js';
import { modOf, nextMod, normFolder, normMeta, sanitize, saveFile, timeout, uid } from './lib/util.js';

const routeOf = () => {
  const h = location.hash.slice(1);
  return h.startsWith('doc-') ? h.slice(4) : null;
};

export default function App() {
  const { ask, toast } = useUI();
  const B = useRef(null);
  const [docs, setDocsState] = useState([]);
  const [folders, setFoldersState] = useState([]);
  const docsRef = useRef([]);
  const foldersRef = useRef([]);
  const [loaded, setLoaded] = useState(false);
  const [canSync, setCanSync] = useState(false); // 브라우저 저장소에서 목록을 제대로 불러왔을 때만 동기화
  const [reload, setReload] = useState(0); // 열려 있는 글이 밖에서 바뀌면 편집기를 새로 불러옴
  const [notice, setNotice] = useState('');
  const [openId, setOpenId] = useState(routeOf);
  const editorApi = useRef(null);

  // state와 ref를 함께 갱신 (비동기 저장에서 최신 값을 읽기 위해)
  const setDocs = useCallback((fn) => { docsRef.current = typeof fn === 'function' ? fn(docsRef.current) : fn; setDocsState(docsRef.current); }, []);
  const setFolders = useCallback((fn) => { foldersRef.current = typeof fn === 'function' ? fn(foldersRef.current) : fn; setFoldersState(foldersRef.current); }, []);

  const failSave = useCallback((e) => {
    console.error(e);
    toast('저장하지 못했어요. 저장 공간이 부족한지 확인해 주세요.', 4000);
  }, [toast]);

  /* ---------- 시작: 저장소 연결 후 목록 불러오기 ---------- */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const b = idbBackend();
        await timeout(b.ready, 5000);
        B.current = b;
      } catch {
        B.current = memBackend();
        setNotice('이 브라우저에서는 저장소를 쓸 수 없어 창을 닫으면 글이 사라져요. 백업을 내려받아 주세요.');
      }
      try {
        const [m, f] = await timeout(Promise.all([B.current.metas(), B.current.folders()]), 12000);
        if (!alive) return;
        setDocs(m || []);
        setFolders(f || []);
        setCanSync(B.current.kind === 'idb');
      } catch (e) {
        console.error(e);
        setNotice('서재를 불러오지 못했어요. 새로고침해 주세요.');
      }
      if (alive) setLoaded(true);
    })();
    return () => { alive = false; };
  }, [setDocs, setFolders]);

  /* ---------- 문서 다루기 ---------- */
  const getDoc = (id) => docsRef.current.find((d) => d.id === id);

  const updateDoc = useCallback(async (id, patch, persist = true) => {
    let next = null;
    setDocs((ds) => ds.map((d) => (d.id === id ? (next = { ...d, ...patch, mod: nextMod(d) }) : d)));
    if (!next || !persist) return next;
    const { fresh, ...rec } = next;
    try {
      await queue('m:' + id, () => B.current.putMeta(rec));
      if (fresh) setDocs((ds) => ds.map((d) => (d.id === id ? { ...d, fresh: false } : d)));
    } catch (e) {
      failSave(e);
      throw e;
    }
    return next;
  }, [setDocs, failSave]);

  const saveBody = useCallback((id, html) => queue('b:' + id, () => B.current.putBody(id, html)), []);
  const loadBody = useCallback((id) => B.current.getBody(id), []);

  const newDoc = useCallback((view) => {
    const now = Date.now();
    const d = {
      id: uid(), title: '', excerpt: '', folder: view?.startsWith('f:') ? view.slice(2) : '', status: 'draft',
      pinned: view === 'star', trashed: false, created: now, updated: now, chars: 0, nospace: 0, goal: 0, memo: '', fresh: true,
    };
    setDocs((ds) => [...ds, d]);
    location.hash = 'doc-' + d.id;
  }, [setDocs]);

  const purgeDoc = useCallback(async (id) => {
    try {
      await queue('b:' + id, () => B.current.delBody(id));
      await queue('m:' + id, () => B.current.delMeta(id));
      noteDelete('doc', id);
      setDocs((ds) => ds.filter((d) => d.id !== id));
    } catch (e) { failSave(e); }
  }, [setDocs, failSave]);

  const dupDoc = useCallback(async (id) => {
    const d = getDoc(id);
    if (!d) return;
    const html = await B.current.getBody(id);
    const now = Date.now();
    const n = { ...d, id: uid(), title: (d.title || '제목 없음') + ' (사본)', created: now, updated: now, mod: now, pinned: false, fresh: false };
    try {
      await saveBody(n.id, html);
      const { fresh, ...rec } = n;
      await B.current.putMeta(rec);
      setDocs((ds) => [...ds, n]);
      toast('사본을 만들었어요');
    } catch (e) { failSave(e); }
  }, [saveBody, setDocs, toast, failSave]);

  const trashDoc = useCallback(async (id, on = true) => {
    await updateDoc(id, { trashed: on, trashedAt: on ? Date.now() : 0 }).catch(() => {});
    toast(on ? '휴지통으로 옮겼어요' : '되살렸어요');
  }, [updateDoc, toast]);

  /* ---------- 폴더 ---------- */
  const createFolder = useCallback(async () => {
    const name = await ask({ title: '새 작품 폴더', message: '작품이나 연재 단위로 글을 묶어 보세요.', input: 'text', label: '폴더 이름', placeholder: '예: 장편 「겨울의 숲」', ok: '만들기' });
    if (!name || !name.trim()) return null;
    const f = { id: uid(), name: name.trim().slice(0, 60), order: Date.now(), mod: Date.now() };
    try {
      await queue('f:' + f.id, () => B.current.putFolder(f));
      setFolders((fs) => [...fs, f]);
      return f;
    } catch (e) { failSave(e); return null; }
  }, [ask, setFolders, failSave]);

  const renameFolder = useCallback(async (id) => {
    const f = foldersRef.current.find((x) => x.id === id);
    if (!f) return;
    const n = await ask({ title: '폴더 이름 바꾸기', input: 'text', label: '폴더 이름', value: f.name, ok: '저장' });
    if (!n || !n.trim()) return;
    const nf = { ...f, name: n.trim().slice(0, 60), mod: nextMod(f) };
    await queue('f:' + id, () => B.current.putFolder(nf)).catch(failSave);
    setFolders((fs) => fs.map((x) => (x.id === id ? nf : x)));
  }, [ask, setFolders, failSave]);

  // ids 순서대로 폴더 순서를 1, 2, 3…으로 다시 매김 (바뀐 폴더만 저장해서 다른 기기에도 전해짐)
  const reorderFolders = useCallback(async (ids) => {
    const cur = foldersRef.current;
    const next = cur.map((f) => {
      const i = ids.indexOf(f.id);
      return i < 0 || f.order === i + 1 ? f : { ...f, order: i + 1, mod: nextMod(f) };
    });
    setFolders(next);
    for (const f of next) if (!cur.includes(f)) await queue('f:' + f.id, () => B.current.putFolder(f)).catch(failSave);
  }, [setFolders, failSave]);

  const deleteFolder = useCallback(async (id) => {
    if (!(await ask({ title: '폴더를 삭제할까요?', message: '폴더 안의 글은 지워지지 않고 미분류로 옮겨집니다.', ok: '폴더 삭제', danger: true }))) return false;
    for (const d of docsRef.current.filter((d) => d.folder === id)) updateDoc(d.id, { folder: '' }).catch(() => {});
    await queue('f:' + id, () => B.current.delFolder(id)).then(() => noteDelete('folder', id)).catch(failSave);
    setFolders((fs) => fs.filter((x) => x.id !== id));
    return true;
  }, [ask, updateDoc, setFolders, failSave]);

  /* ---------- 백업 ---------- */
  const exportAll = useCallback(async () => {
    toast('백업을 만드는 중…', 20000);
    try {
      const out = [];
      for (const d of docsRef.current) { const { fresh, ...rec } = d; out.push({ ...rec, html: await B.current.getBody(d.id) }); }
      const day = new Date();
      const stamp = `${day.getFullYear()}${String(day.getMonth() + 1).padStart(2, '0')}${String(day.getDate()).padStart(2, '0')}`;
      saveFile(`문서-백업-${stamp}.json`, JSON.stringify({ app: 'geulbang', v: 1, at: Date.now(), folders: foldersRef.current, docs: out }), 'application/json');
      toast('백업 파일을 내려받았어요');
    } catch (e) { console.error(e); toast('백업하지 못했어요'); }
  }, [toast]);

  const importAll = useCallback(async (file) => {
    let data;
    try { data = JSON.parse(await file.text()); } catch { return toast('백업 파일을 읽지 못했어요'); }
    if (!data || data.app !== 'geulbang' || !Array.isArray(data.docs)) return toast('문서 백업 파일이 아니에요');
    if (!(await ask({ title: '백업 불러오기', message: `글 ${data.docs.length}편과 폴더 ${(data.folders || []).length}개를 불러옵니다. 같은 글이 이미 있으면 백업 내용으로 바뀝니다.`, ok: '불러오기' }))) return;
    toast('불러오는 중…', 60000);
    try {
      for (const fo of data.folders || []) {
        if (!fo || typeof fo.id !== 'string') continue;
        const x = { ...normFolder(fo, fo.id.slice(0, 40)), mod: Date.now() };
        await B.current.putFolder(x);
        setFolders((fs) => [...fs.filter((y) => y.id !== x.id), x]);
      }
      for (const d of data.docs) {
        if (!d || typeof d.id !== 'string') continue;
        const m = { ...normMeta(d, d.id.replace(/[^\w-]/g, '').slice(0, 40) || uid()), mod: Date.now() };
        await B.current.putBody(m.id, sanitize(String(d.html || '')));
        await B.current.putMeta(m);
        setDocs((ds) => [...ds.filter((x) => x.id !== m.id), m]);
      }
      toast('백업을 불러왔어요');
    } catch (e) { failSave(e); }
  }, [ask, toast, setDocs, setFolders, failSave]);

  /* ---------- 동기화: 서버에서 온 글을 이 기기에 반영 ---------- */
  const syncApp = useMemo(() => {
    const openEditor = (id) => (editorApi.current?.id === id ? editorApi.current : null);
    return {
      flush: async () => { await editorApi.current?.flush(); },
      metas: () => B.current.metas(),
      folders: () => B.current.folders(),
      getBody: (id) => B.current.getBody(id),
      // seen: 동기화가 비교할 때 본 수정 표시. 그사이 또 고쳤으면 덮어쓰지 않고 false
      apply: async (kind, rec, html, seen) => {
        if (kind === 'folder') {
          const cur = foldersRef.current.find((f) => f.id === rec.id);
          if (cur ? modOf(cur) !== seen : seen != null) return false;
          setFolders((fs) => [...fs.filter((f) => f.id !== rec.id), rec]);
          await queue('f:' + rec.id, () => B.current.putFolder(rec));
          return true;
        }
        const ok = () => {
          const cur = getDoc(rec.id);
          return (cur ? modOf(cur) === seen : seen == null) && !openEditor(rec.id)?.dirty();
        };
        if (!ok()) return false;
        await saveBody(rec.id, html);
        if (!ok()) return false;
        const changed = getDoc(rec.id)?.updated !== rec.updated;
        setDocs((ds) => [...ds.filter((d) => d.id !== rec.id), rec]);
        if (changed && openEditor(rec.id)) setReload((n) => n + 1);
        await queue('m:' + rec.id, () => B.current.putMeta(rec));
        return true;
      },
      remove: async (kind, id, seen) => {
        if (kind === 'folder') {
          if (modOf(foldersRef.current.find((f) => f.id === id)) !== seen) return false;
          setFolders((fs) => fs.filter((f) => f.id !== id));
          await queue('f:' + id, () => B.current.delFolder(id));
          return true;
        }
        const ed = openEditor(id);
        if (modOf(getDoc(id)) !== seen || ed?.dirty()) return false;
        setDocs((ds) => ds.filter((d) => d.id !== id));
        if (ed) { editorApi.current = null; location.hash = 'home'; toast('다른 기기에서 삭제한 글이에요'); }
        await queue('b:' + id, () => B.current.delBody(id));
        await queue('m:' + id, () => B.current.delMeta(id));
        return true;
      },
    };
  }, [setDocs, setFolders, saveBody, toast]);
  const sync = useSync({ ready: canSync, app: syncApp, docs, folders, ask, toast });

  // 같은 브라우저의 다른 탭에서 바뀐 내용을, 이 탭으로 돌아왔을 때 다시 읽음
  useEffect(() => {
    if (!canSync) return;
    const onFocus = async () => {
      if (document.hidden) return;
      const [m, f] = await Promise.all([B.current.metas(), B.current.folders()]).catch(() => []);
      if (!m) return;
      const old = docsRef.current, api = editorApi.current;
      const merge = (cur, saved) => {
        const by = new Map(cur.map((x) => [x.id, x]));
        const next = saved.map((x) => (modOf(by.get(x.id)) >= modOf(x) ? by.get(x.id) : x));
        const ids = new Set(saved.map((x) => x.id));
        next.push(...cur.filter((x) => x.fresh && !ids.has(x.id)));
        return next.length === cur.length && next.every((x) => by.get(x.id) === x) ? cur : next;
      };
      if (api && !api.dirty()) {
        const a = old.find((d) => d.id === api.id), b = m.find((d) => d.id === api.id);
        if (a && b && modOf(b) > modOf(a) && a.updated !== b.updated) setReload((n) => n + 1);
        if (a && !b && !a.fresh) location.hash = 'home';
      }
      if (!(api && api.dirty())) setDocs((cur) => merge(cur, m));
      setFolders((cur) => merge(cur, f));
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [canSync, setDocs, setFolders]);

  /* ---------- 화면 전환 (#doc-아이디 / #home) ---------- */
  useEffect(() => {
    const onHash = async () => {
      const next = routeOf();
      const api = editorApi.current;
      if (api && api.id !== next) {
        const { id, empty } = await api.flush();
        // 제목도 본문도 없는 새 글은 남기지 않음
        if (empty) { setDocs((ds) => ds.filter((d) => d.id !== id)); B.current.delMeta(id).then(() => noteDelete('doc', id)).catch(() => {}); B.current.delBody(id).catch(() => {}); }
      }
      setOpenId(next);
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [setDocs]);

  const openDoc = openId && loaded ? docs.find((d) => d.id === openId) : null;
  useEffect(() => {
    if (loaded && openId && !docsRef.current.find((d) => d.id === openId)) location.hash = 'home';
  }, [loaded, openId]);

  if (openDoc)
    return (
      <Editor
        key={openDoc.id + ':' + reload}
        sync={sync}
        doc={openDoc}
        docs={docs}
        folders={folders}
        apiRef={editorApi}
        loadBody={loadBody}
        saveBody={saveBody}
        updateDoc={updateDoc}
        createFolder={createFolder}
        newDoc={newDoc}
        dupDoc={dupDoc}
        failSave={failSave}
      />
    );

  return (
    <Home
      docs={docs}
      folders={folders}
      loaded={loaded}
      notice={notice}
      sync={sync}
      actions={{ newDoc, updateDoc, purgeDoc, dupDoc, trashDoc, createFolder, renameFolder, reorderFolders, deleteFolder, exportAll, importAll }}
    />
  );
}

