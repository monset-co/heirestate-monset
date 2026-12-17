-- Folders in Documents and Presentations, like Windows: folders inside folders, each optionally
-- for one property or listing (a file put in it is filed under that property too). Documents has
-- one fixed folder, Templates: the forms and agreements the team drafts from. Mons reads its list
-- on every chat (admin/worker/mons.js), and a template swapped for a new version keeps its id, so
-- she always works from the latest one.
create table library_folders (
  id bigint generated always as identity primary key,
  shelf text not null check (shelf in ('documents', 'presentations')),
  parent_id bigint references library_folders (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  kind text check (kind = 'templates'),
  inventory_id bigint references inventory (id) on delete set null,
  listing_id bigint references listings (id) on delete set null,
  created_by text default lower(auth.jwt() ->> 'email'),
  created_at timestamptz not null default now()
);
create unique index library_folders_one_templates on library_folders (shelf) where kind = 'templates';
create index library_folders_parent on library_folders (parent_id);
alter table library_folders enable row level security;
create policy admins on library_folders for all to authenticated using ((select is_admin())) with check ((select is_admin()));

-- the Templates folder stays: it can't be deleted, renamed or put inside another folder
create function keep_templates_folder() returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'The Templates folder can''t be deleted';
  end if;
  if new.name is distinct from old.name or new.parent_id is distinct from old.parent_id or new.kind is distinct from old.kind then
    raise exception 'The Templates folder can''t be renamed or moved';
  end if;
  return new;
end $$;
create trigger keep_templates_folder before update or delete on library_folders
  for each row when (old.kind = 'templates') execute function keep_templates_folder();

insert into library_folders (shelf, name, kind, created_by) values ('documents', 'Templates', 'templates', null);

-- where each file sits (null: the shelf's top level), and which version it is
alter table library_files
  add column folder_id bigint references library_folders (id) on delete set null,
  add column version int not null default 1,
  add column replaced_at timestamptz;
create index library_files_folder on library_files (folder_id);

-- deleting a folder keeps what's in it: its files and folders move up one level
create function delete_library_folder(p_id bigint) returns void
language sql set search_path = '' as $$
  update public.library_files set folder_id = (select parent_id from public.library_folders where id = p_id) where folder_id = p_id;
  update public.library_folders set parent_id = (select parent_id from public.library_folders where id = p_id) where parent_id = p_id;
  delete from public.library_folders where id = p_id;
$$;
revoke execute on function delete_library_folder(bigint) from public, anon;

-- every file in Templates or a folder inside it, for Mons and the admin
create view library_templates with (security_invoker = true) as
  with recursive t as (
    select id, name, array[]::text[] as path from public.library_folders where kind = 'templates'
    union all
    select f.id, f.name, t.path || f.name from public.library_folders f join t on f.parent_id = t.id
  )
  select l.id, l.file_name, l.size, l.version, l.replaced_at, l.created_at, l.content, array_to_string(t.path, ' › ') as subfolder
  from public.library_files l join t on l.folder_id = t.id;
revoke all on library_templates from anon;
