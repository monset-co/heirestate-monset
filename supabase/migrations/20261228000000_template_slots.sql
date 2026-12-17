-- Template slots: the kinds of document the team drafts from ("Acknowledgement receipt", "Lease
-- contract"), each holding its current file in Documents › Templates. The team adds new kinds as
-- they need them; a slot can wait empty for its file. A new version swaps the file in place (same
-- id), so the slot and Mons always point at the latest.
create table template_slots (
  id bigint generated always as identity primary key,
  name text not null unique check (length(btrim(name)) between 1 and 80),
  file_id bigint unique references library_files (id) on delete set null,
  created_by text default lower(auth.jwt() ->> 'email'),
  created_at timestamptz not null default now()
);
alter table template_slots enable row level security;
create policy admins on template_slots for all to authenticated using ((select is_admin())) with check ((select is_admin()));

-- what's already in Templates gets a slot each, named after the file: "acknowledgment-receipt.pdf"
-- is "Acknowledgment receipt"
with recursive t as (
  select id from library_folders where kind = 'templates'
  union all
  select f.id from library_folders f join t on f.parent_id = t.id
), named as (
  select l.id, btrim(regexp_replace(regexp_replace(l.file_name, '\.[^.]+$', ''), '[-_]+', ' ', 'g')) as n
  from library_files l join t on l.folder_id = t.id
)
insert into template_slots (name, file_id, created_by)
select distinct on (lower(n)) left(upper(left(n, 1)) || substr(n, 2), 80), id, null from named where n <> '' order by lower(n), id
on conflict do nothing;

-- the slots, A to Z, each with its file if it has one (Mons' list_templates, the admin)
drop view library_templates;
create view library_templates with (security_invoker = true) as
  select s.id as slot_id, s.name as slot, l.id, l.file_name, l.size, l.version, l.replaced_at, l.created_at, l.content
  from public.template_slots s left join public.library_files l on l.id = s.file_id;
revoke all on library_templates from anon;
