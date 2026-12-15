-- 문서 앱 동기화용 설정. Supabase 대시보드의 SQL Editor에 전체를 붙여 넣고 Run을 누르세요.
-- 여러 번 실행해도 저장된 글은 지워지지 않습니다.

-- 글과 폴더 (kind: doc | folder)
create table if not exists public.records (
  user_id    uuid        not null default auth.uid() references auth.users (id) on delete cascade,
  kind       text        not null check (kind in ('doc', 'folder')),
  id         text        not null check (char_length(id) between 1 and 100),
  data       jsonb       not null default '{}',
  body       text        not null default '',
  media      text[]      not null default '{}',
  deleted    boolean     not null default false,
  rev        bigint      not null default 1,
  updated_at timestamptz not null default now(),
  primary key (user_id, kind, id)
);

-- 저장할 때마다 버전(rev)을 1씩 올림. 두 기기가 동시에 고쳤는지 알아내는 데 씀
create or replace function public.records_bump() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.rev := case when tg_op = 'INSERT' then 1 else old.rev + 1 end;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists records_bump on public.records;
create trigger records_bump before insert or update on public.records
  for each row execute function public.records_bump();

-- 로그인한 사람이 자기 글만 읽고 쓸 수 있게 함
alter table public.records enable row level security;
revoke all on public.records from anon, authenticated;
grant select, insert, update on public.records to authenticated;

drop policy if exists "own select" on public.records;
drop policy if exists "own insert" on public.records;
drop policy if exists "own update" on public.records;
create policy "own select" on public.records for select to authenticated using ((select auth.uid()) = user_id);
create policy "own insert" on public.records for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own update" on public.records for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- 이미지·영상 (비공개 저장소, 사용자별 폴더)
insert into storage.buckets (id, name, public) values ('media', 'media', false)
on conflict (id) do update set public = false;

drop policy if exists "own media select" on storage.objects;
drop policy if exists "own media insert" on storage.objects;
drop policy if exists "own media delete" on storage.objects;
create policy "own media select" on storage.objects for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own media insert" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "own media delete" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = (select auth.uid())::text);
