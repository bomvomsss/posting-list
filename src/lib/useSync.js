import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { linkError, sb } from './supabase.js';
import { mediaStore, syncOnce } from './sync.js';
import { LS } from './util.js';
import { ALT } from '../components/UI.jsx';

const authMessage = (e) =>
  /after \d+ seconds?/i.test(e.message) ? '방금 메일을 보냈어요. 1분쯤 기다렸다가 다시 시도해 주세요.'
  : e.status === 429 ? '메일을 너무 자주 보냈어요. 한 시간쯤 뒤에 다시 시도해 주세요.'
  : e.code === 'email_address_not_authorized' ? '이 주소로는 메일을 보낼 수 없어요. Supabase에 가입한 이메일을 써 주세요.'
  : /signups? not allowed/i.test(e.message) ? '등록되지 않은 이메일이에요.'
  : e.code === 'otp_expired' ? '코드가 틀렸거나 만료됐어요.'
  : /sending .*email|smtp/i.test(e.message) || e.code === 'unexpected_failure'
    ? `메일을 보내지 못했어요. Supabase의 SMTP 설정(주소, 포트, 앱 비밀번호)을 확인해 주세요. (${e.message})`
  : e.name === 'AuthRetryableFetchError' || !navigator.onLine ? '서버에 연결하지 못했어요. 인터넷 연결을 확인해 주세요.'
  : `로그인하지 못했어요: ${e.message || e.code || e.status}`;

// 여러 탭이 한꺼번에 동기화하지 않게 함
const locked = (fn) => (navigator.locks ? navigator.locks.request('gb-sync', fn) : fn());

// 로그인 상태와 동기화 시점을 관리. ready: 브라우저 저장소를 쓸 수 있고 목록을 다 불러왔는지
export function useSync({ ready, app, docs, folders, ask, toast }) {
  const [user, setUser] = useState(null); // { id, email }
  const [okId, setOkId] = useState(null); // 이 기기의 글을 합쳐도 된다고 확인된 계정
  const [status, setStatus] = useState('off'); // off | sync | ok | offline | setup | error
  const busy = useRef(false), more = useRef(false), asking = useRef(false), uidRef = useRef(null);
  const uid = user?.id;
  const active = ready && uid && okId === uid ? uid : null;
  uidRef.current = active;
  const media = useMemo(() => (active ? mediaStore(sb, active) : null), [active]);

  useEffect(() => {
    if (linkError) {
      history.replaceState(null, '', location.pathname + '#home');
      toast('로그인 링크가 만료됐거나 이미 쓴 링크예요. 다시 로그인해 주세요.', 5000);
    }
    const { data } = sb.auth.onAuthStateChange((_, s) =>
      setUser((o) => (o?.id === s?.user.id ? o : s ? { id: s.user.id, email: s.user.email } : null)));
    return () => data.subscription.unsubscribe();
  }, [toast]);

  // 다른 계정의 글이 남아 있는 기기라면 합쳐도 되는지 먼저 물어봄
  useEffect(() => {
    if (!uid) { setOkId(null); setStatus('off'); return; }
    if (!ready || okId === uid || asking.current) return;
    const owner = LS.get('owner', null);
    const accept = () => { LS.set('owner', uid); setOkId(uid); };
    if (!owner || owner === uid) return accept();
    asking.current = true;
    ask({ title: '다른 계정의 글이 있어요', message: '이 브라우저에는 다른 계정으로 쓰던 글이 남아 있습니다. 계속하면 그 글이 지금 로그인한 계정에도 올라갑니다.', ok: '합치기' })
      .then((yes) => { asking.current = false; if (yes) accept(); else sb.auth.signOut({ scope: 'local' }); });
  }, [uid, ready, okId, ask]);

  const run = useCallback(async () => {
    if (!active) return;
    if (busy.current) { more.current = true; return; }
    if (!navigator.onLine) return setStatus('offline');
    busy.current = true;
    setStatus('sync');
    try {
      for (let i = 0; i < 5; i++) {
        more.current = false;
        const again = await locked(() => (uidRef.current === active ? syncOnce({ sb, uid: active, media, app }) : false));
        if (!again && !more.current) break;
      }
      if (uidRef.current === active) setStatus('ok');
    } catch (e) {
      console.error(e);
      if (uidRef.current === active)
        setStatus(!navigator.onLine || /fetch|network/i.test(e.message) ? 'offline' : ['PGRST205', '42P01'].includes(e.code) || /bucket not found/i.test(e.message) ? 'setup' : 'error');
    } finally { busy.current = false; }
  }, [active, media, app]);

  // 글이나 폴더가 바뀌면 잠시 뒤, 화면으로 돌아오거나 인터넷이 연결되면 바로, 그 밖에는 1분마다
  useEffect(() => {
    if (!active) return;
    const t = setTimeout(run, 3000);
    return () => clearTimeout(t);
  }, [active, docs, folders, run]);
  useEffect(() => {
    if (!active) return;
    run();
    const onShow = () => { if (!document.hidden) run(); };
    const onVis = () => run();
    const t = setInterval(onShow, 60000);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('online', run);
    window.addEventListener('offline', run);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('online', run);
      window.removeEventListener('offline', run);
    };
  }, [active, run]);

  // 메일을 보낸 뒤 앱이 새로 열리거나 코드를 틀려도, 한 시간 안에는 메일을 다시 받지 않고 코드를 이어서 입력할 수 있음
  // 메일을 보낸 뒤 앱이 새로 열리거나 코드를 틀려도, 한 시간 안에는 메일을 다시 받지 않고 코드를 이어서 입력할 수 있음
  const login = useCallback(async () => {
    const sent = LS.get('otp', null);
    let email = sent && Date.now() - sent.at < 36e5 ? sent.email : '';
    for (;;) {
      if (!email) {
        email = (await ask({
          title: '로그인', message: '로그인하면 이 브라우저의 글이 내 계정에 올라가고, 다른 기기에서도 이어 쓸 수 있어요. 비밀번호 대신 이메일로 로그인 코드를 보내 드립니다.',
          input: 'email', label: '이메일', placeholder: 'name@example.com', value: sent?.email || '', ok: '메일 받기',
        }))?.trim();
        if (!email) return;
        toast('메일을 보내는 중…', 20000);
        const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.origin + location.pathname } });
        if (error) { console.error(error); return toast(authMessage(error), 6000); }
        LS.set('otp', { email, at: Date.now() });
        toast('메일을 보냈어요. 새 메일이 안 보이면 1분쯤 기다리거나 스팸함을 확인해 주세요.', 5000);
      }
      const v = await ask({
        title: '로그인 코드 입력', message: `${email}로 보낸 가장 최근 메일의 숫자 코드를 입력하거나, 메일의 링크를 눌러 주세요.`,
        input: 'text', label: '숫자 코드', ok: '로그인', alt: '메일 다시 보내기',
      });
      if (v === ALT) { LS.set('otp', null); email = ''; continue; }
      const token = (v || '').replace(/\D/g, '');
      if (!token) return;
      const { error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
      if (error) { console.error(error); return toast(authMessage(error), 6000); }
      return toast('로그인했어요');
    }
  }, [ask, toast]);
  useEffect(() => { if (uid) LS.set('otp', null); }, [uid]);

  const logout = useCallback(async () => {
    if (!(await ask({ title: '로그아웃할까요?', message: `${user?.email || ''} 계정의 동기화를 멈춥니다. 이 브라우저에 저장된 글은 지워지지 않고 남아 있어요. 함께 쓰는 컴퓨터라면 주의해 주세요.`, ok: '로그아웃' }))) return;
    await run();
    await sb.auth.signOut({ scope: 'local' });
    toast('로그아웃했어요');
  }, [ask, toast, run, user]);

  return { user, status, run, login, logout };
}
