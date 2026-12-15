// 브라우저 저장소(IndexedDB)와 Supabase를 맞추는 동기화
// - 글은 늘 브라우저에 먼저 저장되고, 여기서 바뀐 것만 올리고 내려받음
// - st(동기화 기록): 마지막으로 맞춘 때의 서버 버전(rev)과 기기 쪽 수정 표시(mod)
// - 양쪽에서 본문을 고쳤으면 이 기기의 글을 남기고, 서버의 글은 사본으로 따로 저장함
import { LS, modOf, normFolder, normMeta, toDataURL } from './util.js';

const PAGE = 1000;
const CONTENT = ['title', 'excerpt', 'chars', 'nospace', 'updated'];
const pick = (o, ks) => Object.fromEntries(ks.map((k) => [k, o[k]]));

// 완전히 지운 글·폴더를 적어 두었다가 다음 동기화 때 서버에서도 지움
export const noteDelete = (kind, id) => LS.set('dels', [...LS.get('dels', []).filter((d) => d.kind !== kind || d.id !== id), { kind, id }]);

const must = ({ data, error }) => { if (error) throw error; return data; };
const sha = async (blob) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map((b) => b.toString(16).padStart(2, '0')).join('');

/* ---------- 이미지·영상: 본문의 data: 주소 ↔ 서버 파일(gbmedia:이름) ---------- */
export function mediaStore(sb, uid) {
  const bucket = sb.storage.from('media');
  const there = new Set(); // 이번 실행에서 서버에 있는 것을 확인한 파일
  return {
    async pack(html) {
      const media = [], map = new Map();
      for (const [, url] of html.matchAll(/src="(data:[^"]+)"/g)) {
        if (map.has(url)) continue;
        const blob = await (await fetch(url)).blob();
        const name = (await sha(blob)) + '.' + (blob.type.split('/')[1] || 'bin').replace(/[^\w]/g, '').slice(0, 10);
        map.set(url, name);
        if (!media.includes(name)) media.push(name);
        if (there.has(name)) continue;
        const { data: exists } = await bucket.exists(`${uid}/${name}`);
        if (!exists) {
          const { error } = await bucket.upload(`${uid}/${name}`, blob, { contentType: blob.type });
          if (error && !/exist|duplicate/i.test(error.message)) throw error;
        }
        there.add(name);
      }
      return { body: html.replace(/src="(data:[^"]+)"/g, (_, u) => `src="gbmedia:${map.get(u)}"`), media };
    },
    async unpack(body) {
      const map = new Map();
      for (const [, name] of body.matchAll(/src="gbmedia:([\w.]+)"/g)) {
        if (map.has(name)) continue;
        const blob = must(await bucket.download(`${uid}/${name}`));
        if ((await sha(blob)) !== name.split('.')[0]) throw new Error('내려받은 파일이 손상됨: ' + name);
        map.set(name, await toDataURL(blob));
        there.add(name);
      }
      return body.replace(/src="gbmedia:([\w.]+)"/g, (_, n) => `src="${map.get(n)}"`);
    },
    // 더는 어느 글에서도 쓰지 않는 파일을 서버에서 지움
    async clean(names) {
      if (!names?.length) return;
      try {
        const rows = must(await sb.from('records').select('media').eq('deleted', false).overlaps('media', names));
        const used = new Set(rows.flatMap((r) => r.media));
        const dead = names.filter((n) => !used.has(n));
        dead.forEach((n) => there.delete(n));
        if (dead.length) must(await bucket.remove(dead.map((n) => `${uid}/${n}`)));
      } catch (e) { console.warn('쓰지 않는 파일 정리 실패', e); }
    },
  };
}

/* ---------- 동기화 한 번 ----------
 app: { flush, getBody, metas, folders, apply(kind, rec, html, seenMod), remove(kind, id, seenMod) }
 apply/remove는 그사이 기기에서 또 고쳤으면 아무것도 하지 않고 false를 돌려줌
 돌려주는 값: true면 아직 맞출 것이 남아 한 번 더 실행해야 함 */
export async function syncOnce({ sb, uid, media, app }) {
  const key = 'sync.' + uid;
  const st = LS.get(key, { doc: {}, folder: {} });
  const keep = () => LS.set(key, st);
  let again = false;
  const failed = [];

  await app.flush();

  const remote = { doc: new Map(), folder: new Map() };
  for (let from = 0; ; from += PAGE) {
    const rows = must(await sb.from('records').select('kind,id,rev,deleted').order('kind').order('id').range(from, from + PAGE - 1));
    if (!Array.isArray(rows)) throw new Error('서버 응답이 올바르지 않음');
    for (const r of rows) remote[r.kind].set(r.id, r);
    if (rows.length < PAGE) break;
  }
  const dels = LS.get('dels', []); // 목록보다 먼저 읽어야 동기화 도중에 지운 글을 놓치지 않음
  const local = {
    folder: new Map((await app.folders()).map((f) => [f.id, f])),
    doc: new Map((await app.metas()).map((d) => [d.id, d])),
  };

  const fetchRow = async (kind, id) => must(await sb.from('records').select('data,body,media,rev,deleted').eq('kind', kind).eq('id', id).single());
  // rev가 base일 때만 덮어씀. 그사이 다른 기기가 고쳤으면 null
  const writeRow = async (kind, id, row, base) => {
    const q = sb.from('records');
    const { data, error } = base == null
      ? await q.insert({ kind, id, ...row }).select('rev')
      : await q.update(row).eq('kind', kind).eq('id', id).eq('rev', base).select('rev');
    if (error?.code === '23505') return null;
    if (error) throw error;
    return data[0]?.rev ?? null;
  };
  const record = (kind, rec, rev, m = []) => { st[kind][rec.id] = { rev, mod: modOf(rec), updated: rec.updated, m }; keep(); };

  const push = async (kind, rec, base, packed) => {
    const p = packed || (kind === 'doc' ? await media.pack(await app.getBody(rec.id)) : { body: '', media: [] });
    const { fresh, ...data } = rec;
    const rev = await writeRow(kind, rec.id, { data, body: p.body, media: p.media, deleted: false }, base);
    if (rev == null) { again = true; return; }
    const old = st[kind][rec.id]?.m || [];
    record(kind, rec, rev, p.media);
    await media.clean(old.filter((n) => !p.media.includes(n)));
  };
  const take = async (kind, id, row, L, rec = null) => {
    const server = kind === 'doc' ? normMeta(row.data, id) : normFolder(row.data, id);
    const html = kind === 'doc' ? await media.unpack(row.body) : null;
    if (!(await app.apply(kind, rec || server, html, L ? modOf(L) : null))) { again = true; return; }
    record(kind, server, row.rev, row.media);
    if (rec) again = true; // 합친 정보는 다음 차례에 올림
  };

  const merge = async (id, L) => {
    const row = await fetchRow('doc', id), s = st.doc[id];
    if (row.deleted) return push('doc', L, row.rev);
    const server = normMeta(row.data, id);
    const mine = !s || L.updated !== s.updated, theirs = !s || server.updated !== s.updated;
    const newer = modOf(L) > modOf(server);
    if (theirs && !mine) return take('doc', id, row, L, newer ? { ...L, ...pick(server, CONTENT) } : null);
    if (mine && !theirs) return push('doc', L, row.rev);
    const packed = await media.pack(await app.getBody(id));
    if (packed.body === row.body) return newer ? push('doc', L, row.rev, packed) : take('doc', id, row, L);
    // 양쪽 본문이 다름: 서버 글을 사본으로 남김. 아이디가 정해져 있어 다시 시도해도 사본이 늘지 않음
    const cid = `${id}r${row.rev}`;
    if (!local.doc.has(cid)) {
      const copy = { ...server, id: cid, title: (server.title || '제목 없음') + ' (다른 기기에서 쓴 버전)', pinned: false, mod: Date.now() };
      if (!(await app.apply('doc', copy, await media.unpack(row.body), null))) { again = true; return; }
      again = true;
    }
    await push('doc', L, row.rev, packed);
  };

  /* 지운 것 먼저 올리기 */
  for (const d of dels) {
    const s = st[d.kind][d.id], R = remote[d.kind].get(d.id);
    // 지운 뒤 다시 불러왔거나, 다른 기기에서 그사이 고친 글은 지우지 않음
    if (s && R && !R.deleted && !local[d.kind].has(d.id) && R.rev === s.rev) {
      const rev = await writeRow(d.kind, d.id, { data: {}, body: '', media: [], deleted: true }, s.rev);
      if (rev == null) again = true;
      else { R.deleted = true; R.rev = rev; await media.clean(s.m); }
    }
    if (!local[d.kind].has(d.id)) { delete st[d.kind][d.id]; keep(); }
    LS.set('dels', LS.get('dels', []).filter((x) => x.kind !== d.kind || x.id !== d.id));
  }

  for (const kind of ['folder', 'doc'])
    for (const id of new Set([...local[kind].keys(), ...remote[kind].keys()])) {
      const L = local[kind].get(id), R = remote[kind].get(id), s = st[kind][id];
      const dirty = L && (!s || s.mod !== modOf(L));
      const moved = R && (!s || s.rev !== R.rev);
      try {
        if (!L) {
          if (R && !R.deleted) {
            const row = await fetchRow(kind, id);
            // 동기화하는 사이에 이 기기에서 지운 글은 내려받지 않음
            if (!row.deleted && !LS.get('dels', []).some((d) => d.kind === kind && d.id === id)) await take(kind, id, row, null);
          } else if (s) { delete st[kind][id]; keep(); }
        } else if (!R) await push(kind, L, null);
        else if (R.deleted) {
          if (dirty) await push(kind, L, R.rev);
          else if (await app.remove(kind, id, modOf(L))) { delete st[kind][id]; keep(); }
          else again = true;
        } else if (dirty && !moved) await push(kind, L, R.rev);
        else if (moved && !dirty) await take(kind, id, await fetchRow(kind, id), L);
        else if (dirty && moved) {
          if (kind === 'doc') await merge(id, L);
          else {
            const row = await fetchRow(kind, id);
            if (row.deleted || modOf(L) > modOf(normFolder(row.data, id))) await push(kind, L, row.rev);
            else await take(kind, id, row, L);
          }
        }
      } catch (e) { // 글 하나가 실패해도 나머지는 계속 맞춤
        console.error('동기화 실패', kind, id, e);
        failed.push(e);
      }
    }
  if (failed.length) throw failed[0];
  return again;
}
