-- The Library's tag names: no quote, backslash or brace either (they broke a tag filter: Mons'
-- tags=cs.{…} search). Not checked against tags already there, only new and renamed ones.
alter table doc_tags drop constraint doc_tags_name_check,
  add constraint doc_tags_name_check check (name = btrim(name) and length(name) between 1 and 60 and name !~ '[,"\\{}]') not valid;

-- ── Recently deleted: a lead or an Inventory unit deleted waits 30 days, restorable ───────────
-- Deleting marks it (deleted_at); the normal access sees live rows only, so every page, search and
-- Mons stop seeing it at once. Its notes, files, reminders and links stay, so Restore brings all of
-- it back. "Delete for good" (and the Worker's cron after 30 days) removes it for real: a person
-- asking for their data to be deleted (the Data Privacy Act) is done from the bin straight away.
alter table leads add column deleted_at timestamptz, add column deleted_by text;
alter table inventory add column deleted_at timestamptz, add column deleted_by text;
create index leads_binned on leads (deleted_at) where deleted_at is not null;
create index inventory_binned on inventory (deleted_at) where deleted_at is not null;

drop policy if exists admins on leads;
create policy admins_read on leads for select to authenticated using ((select is_admin()) and deleted_at is null);
create policy admins_add on leads for insert to authenticated with check ((select is_admin()) and deleted_at is null);
create policy admins_edit on leads for update to authenticated using ((select is_admin()) and deleted_at is null) with check ((select is_admin()) and deleted_at is null);
create policy admins_remove on leads for delete to authenticated using ((select is_admin()));
drop policy if exists admins on inventory;
create policy admins_read on inventory for select to authenticated using ((select is_admin()) and deleted_at is null);
create policy admins_add on inventory for insert to authenticated with check ((select is_admin()) and deleted_at is null);
create policy admins_edit on inventory for update to authenticated using ((select is_admin()) and deleted_at is null) with check ((select is_admin()) and deleted_at is null);
create policy admins_remove on inventory for delete to authenticated using ((select is_admin()));

-- into the bin, and back out (p_table: leads or inventory)
create function bin(p_table text, p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  if p_table not in ('leads', 'inventory') then raise exception 'Only leads and Inventory units go in the bin'; end if;
  execute format('update public.%I set deleted_at = now(), deleted_by = lower(auth.jwt() ->> ''email'') where id = $1 and deleted_at is null', p_table) using p_id;
  get diagnostics n = row_count; -- an EXECUTE doesn't set FOUND
  if n = 0 then raise exception 'It''s already gone'; end if;
end $$;
create function unbin(p_table text, p_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  if p_table not in ('leads', 'inventory') then raise exception 'Only leads and Inventory units go in the bin'; end if;
  execute format('update public.%I set deleted_at = null, deleted_by = null where id = $1 and deleted_at is not null', p_table) using p_id;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'It isn''t in Recently deleted any more'; end if;
end $$;
-- what's in the bin, newest first, for its list
create function binned(p_table text)
returns table (id bigint, name text, detail text, deleted_at timestamptz, deleted_by text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  if p_table = 'leads' then
    return query select l.id, l.name, concat_ws(' · ', l.stage, l.mobile, l.email), l.deleted_at, l.deleted_by
      from public.leads l where l.deleted_at is not null order by l.deleted_at desc limit 500;
  elsif p_table = 'inventory' then
    return query select i.id, coalesce(nullif(concat_ws(', ', i.type, coalesce(i.building, i.location)), ''), 'Property #' || i.id),
      concat_ws(' · ', case when i.building is not null then i.location end, 'Owner: ' || i.source), i.deleted_at, i.deleted_by
      from public.inventory i where i.deleted_at is not null order by i.deleted_at desc limit 500;
  else raise exception 'Only leads and Inventory units go in the bin';
  end if;
end $$;
-- for good, from the bin: gives back the stored files to remove (storage won't let the database)
create function purge_binned(p_table text, p_id bigint) returns table (bucket text, path text)
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  if p_table = 'leads' then
    if not exists (select 1 from public.leads l where l.id = p_id and l.deleted_at is not null) then raise exception 'It isn''t in Recently deleted'; end if;
    return query select 'client-files'::text, f.file_path from public.lead_files f where f.lead_id = p_id;
    delete from public.leads l where l.id = p_id;
    delete from public.activity a where a.lead_id = p_id;
    insert into public.activity (entity, entity_id, user_email, action) values ('leads', p_id::text, auth.jwt() ->> 'email', 'deleted on request');
  elsif p_table = 'inventory' then
    if not exists (select 1 from public.inventory i where i.id = p_id and i.deleted_at is not null) then raise exception 'It isn''t in Recently deleted'; end if;
    -- its team photos go with it; its documents stay in the Library, unfiled
    return query delete from public.library_files f where f.inventory_id = p_id and f.shelf = 'photos' returning 'library'::text, f.file_path;
    delete from public.inventory i where i.id = p_id;
  else raise exception 'Only leads and Inventory units go in the bin';
  end if;
end $$;
revoke execute on function bin(text, bigint), unbin(text, bigint), binned(text), purge_binned(text, bigint) from public, anon;
grant execute on function bin(text, bigint), unbin(text, bigint), binned(text), purge_binned(text, bigint) to authenticated;

-- ── Mons' schedules: repeating reminders, reports and checks ─────────────────────────────────
-- Each person's own. The Worker's cron (every 15 minutes) brings a reminder to their private Mons
-- chat with a push; a report or check is marked due, and their admin, when open, asks Mons it with
-- their own sign-in (admin/src/pages/Mons.jsx), so what she sees and does stays theirs, and a big
-- change still waits as a card to confirm. at_time is Philippine time.
create table mons_schedules (
  id bigint generated always as identity primary key,
  email text not null default lower(auth.jwt() ->> 'email'),
  kind text not null check (kind in ('reminder', 'report', 'check')),
  what text not null check (length(btrim(what)) between 1 and 1000),
  every text not null check (every in ('once', 'day', 'weekday', 'week', 'month')),
  at_time time not null,
  weekday smallint check (weekday between 0 and 6), -- 0 Sunday, for "week"
  monthday smallint check (monthday between 1 and 31), -- for "month" (a short month: its last day)
  next_at timestamptz not null,
  due_at timestamptz, -- a report or check waiting for their admin to run it
  last_at timestamptz,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index mons_schedules_next on mons_schedules (next_at) where active;
alter table mons_schedules enable row level security;
create policy own on mons_schedules for all to authenticated
  using ((select is_admin()) and email = lower(auth.jwt() ->> 'email'))
  with check ((select is_admin()) and email = lower(auth.jwt() ->> 'email'));
