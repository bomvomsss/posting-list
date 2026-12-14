// 글 저장소: 브라우저 IndexedDB (안 되면 메모리)
// meta  : 홈 화면 목록에 쓰는 문서 정보 (제목, 글자수, 폴더 등)
// body  : 문서 본문 HTML
// folder: 작품 폴더

export function idbBackend() {
  const ready = new Promise((res, rej) => {
    const r = indexedDB.open('geulbang', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const n of ['meta', 'body', 'folder']) if (!d.objectStoreNames.contains(n)) d.createObjectStore(n, { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const tx = (store, mode, fn) =>
    ready.then(
      (d) =>
        new Promise((res, rej) => {
          const t = d.transaction(store, mode);
          const req = fn(t.objectStore(store));
          t.oncomplete = () => res(req && req.result);
          t.onerror = () => rej(t.error);
        }),
    );
  return {
    kind: 'idb',
    ready,
    metas: () => tx('meta', 'readonly', (s) => s.getAll()),
    putMeta: (m) => tx('meta', 'readwrite', (s) => s.put(m)),
    delMeta: (id) => tx('meta', 'readwrite', (s) => s.delete(id)),
    getBody: (id) => tx('body', 'readonly', (s) => s.get(id)).then((r) => (r ? r.html : '')),
    putBody: (id, html) => tx('body', 'readwrite', (s) => s.put({ id, html })),
    delBody: (id) => tx('body', 'readwrite', (s) => s.delete(id)),
    folders: () => tx('folder', 'readonly', (s) => s.getAll()),
    putFolder: (f) => tx('folder', 'readwrite', (s) => s.put(f)),
    delFolder: (id) => tx('folder', 'readwrite', (s) => s.delete(id)),
  };
}

export function memBackend() {
  const m = new Map(), b = new Map(), f = new Map();
  return {
    kind: 'mem',
    ready: Promise.resolve(),
    metas: async () => [...m.values()],
    putMeta: async (x) => void m.set(x.id, x),
    delMeta: async (id) => void m.delete(id),
    getBody: async (id) => b.get(id) || '',
    putBody: async (id, h) => void b.set(id, h),
    delBody: async (id) => void b.delete(id),
    folders: async () => [...f.values()],
    putFolder: async (x) => void f.set(x.id, x),
    delFolder: async (id) => void f.delete(id),
  };
}

// 같은 문서에 대한 쓰기가 겹치지 않도록 키별로 줄 세우기
const queues = new Map();
export function queue(key, fn) {
  const p = (queues.get(key) || Promise.resolve()).catch(() => {}).then(fn);
  queues.set(key, p);
  return p;
}
