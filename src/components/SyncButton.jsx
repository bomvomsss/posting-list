import Icon from './Icon.jsx';
import { useUI } from './UI.jsx';

const LABEL = {
  sync: '동기화 중…', ok: '동기화됨', offline: '오프라인 (연결되면 올려요)',
  setup: '데이터베이스 설정이 필요해요', error: '동기화하지 못했어요',
};

// 로그인 전에는 로그인 버튼, 로그인 뒤에는 동기화 상태
export default function SyncButton({ sync }) {
  const { menu } = useUI();
  if (!sync.user)
    return <button className="btn login" type="button" aria-label="로그인" title="로그인하고 다른 기기와 동기화" onClick={sync.login}><Icon name="cloud" /><span>로그인</span></button>;
  const label = LABEL[sync.status] || '동기화 준비 중…';
  const bad = ['offline', 'setup', 'error'].includes(sync.status);
  return (
    <button className={'ib sync' + (bad ? ' bad' : '')} type="button" aria-label={label} title={`${label}\n${sync.user.email}`}
      onClick={(e) => menu(e.currentTarget, [
        { t: '지금 동기화', ic: 'restore', k: label, fn: sync.run },
        { t: '로그아웃', ic: 'x', fn: sync.logout },
      ])}>
      <Icon name={bad ? 'cloudoff' : sync.status === 'ok' ? 'cloudok' : 'cloud'} />
    </button>
  );
}
