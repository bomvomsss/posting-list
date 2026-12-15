import { createClient } from '@supabase/supabase-js';

// 공개용 주소와 키. 글은 로그인과 행 단위 보안(supabase/schema.sql)으로 보호됨
const SB_URL = 'https://qvrxbedtwqwhecbjugyg.supabase.co';
const SB_KEY = 'sb_publishable_z6ejpQqkHoLGSKKS-1ngnA_Loa5ELWM';

// 만료된 로그인 링크로 들어오면 주소 뒤에 오류가 붙음. 클라이언트가 주소를 정리하기 전에 읽어 둠
export const linkError = new URLSearchParams(location.hash.slice(1)).get('error_description') || '';

export const sb = createClient(SB_URL, SB_KEY);
