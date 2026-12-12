-- Third audit, 2026-12-12.

-- 1. 20261213 (private chats) replaced Mons's policies with one "for all" policy and so dropped the
--    insert rule from 20261209: anyone could again post a message as Mons or as a colleague, plant a
--    Confirm card or an Undo that runs as whoever presses it, or set tokens to switch her off for
--    the month. Reading keeps the private-chat rule; writing is plain messages of your own again.
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'mons_messages' loop
    execute format('drop policy %I on public.mons_messages', p.policyname);
  end loop;
end $$;
create policy read_own_threads on mons_messages for select to authenticated
  using ((select is_admin()) and (thread is null or thread = lower(auth.jwt() ->> 'email')));
create policy own_messages on mons_messages for insert to authenticated with check (
  (select is_admin()) and (thread is null or thread = lower(auth.jwt() ->> 'email'))
  and not from_mons and author = lower(auth.jwt() ->> 'email')
  and tokens = 0 and usage is null and changes = '[]' and proposals = '[]'
);
revoke update, delete on mons_messages from authenticated;

-- 2. A file sent or drafted in someone's private chat can't be listed or opened by the others.
--    (Files not yet sent, and the team chat's and listing cards', stay open to every admin.)
-- ponytail: scans mons_messages per object; index attachments paths if the chat grows large.
create or replace function mons_upload_private_to_other(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.mons_messages
    where thread is not null and thread <> lower(coalesce(auth.jwt() ->> 'email', ''))
      and attachments @> jsonb_build_array(jsonb_build_object('path', p_path))
  )
$$;
revoke execute on function mons_upload_private_to_other(text) from public, anon;
grant execute on function mons_upload_private_to_other(text) to authenticated;
drop policy if exists "admins use mons uploads" on storage.objects;
create policy "admins use mons uploads" on storage.objects for all to authenticated
  using (bucket_id = 'mons-uploads' and public.is_admin() and not public.mons_upload_private_to_other(name))
  with check (bucket_id = 'mons-uploads' and public.is_admin());

-- 3. Mons's memory no longer holds private chats (admin/worker/memory.js indexes the team chat only).
delete from mons_memory where kind = 'chat'
  and ref_id in (select id from mons_messages where thread is not null);

-- 4. The month's total is for admins who have entered their code. Only where 20261215 (mons_spend)
--    has run; run that one first and then this again to get it.
do $do$
begin
  if to_regclass('public.mons_spend') is null then return; end if;
  execute $f$
    create or replace function public.mons_tokens_this_month() returns bigint
    language sql stable security definer set search_path = '' as $$
      select case when public.is_admin() then
        (select coalesce(sum(tokens), 0) from public.mons_messages
          where created_at >= date_trunc('month', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila')
      + (select coalesce(sum(tokens), 0) from public.mons_spend
          where at >= date_trunc('month', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila')
      end
    $$
  $f$;
end $do$;

-- 5. Who wrote a note, uploaded a file or made a task can't be changed afterwards by someone signed
--    in (a note "by Marilyn", or a shared task taken over and made private). The Worker still can.
create or replace function keep_author() returns trigger language plpgsql set search_path = '' as $$
begin
  if auth.jwt() ->> 'email' is not null then
    new := jsonb_populate_record(new, jsonb_build_object(tg_argv[0], to_jsonb(old) -> tg_argv[0]));
  end if;
  return new;
end $$;
revoke execute on function keep_author() from public, anon, authenticated;
drop trigger if exists keep_author on lead_notes;
create trigger keep_author before update on lead_notes for each row execute function keep_author('author_email');
drop trigger if exists keep_author on lead_files;
create trigger keep_author before update on lead_files for each row execute function keep_author('uploaded_by');
drop trigger if exists keep_author on tasks;
create trigger keep_author before update on tasks for each row execute function keep_author('created_by');
drop trigger if exists keep_author on library_files;
create trigger keep_author before update on library_files for each row execute function keep_author('uploaded_by');
