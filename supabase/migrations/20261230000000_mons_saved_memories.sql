-- Mons's saved memories: rules, preferences and facts she keeps for good and sees in every chat
-- (admin/worker/mons.js, the memory tool; Settings › Mons' memory). owner null: the team's, in every
-- chat; an email: that person's only. Each person sees the team's and their own, never anyone else's.
create table mons_memories (
  id bigint generated always as identity primary key,
  owner text check (owner = lower(owner)),
  body text not null check (length(btrim(body)) between 1 and 500),
  created_by text not null default lower(auth.jwt() ->> 'email'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index mons_memories_owner on mons_memories (owner);
alter table mons_memories enable row level security;
create policy admins on mons_memories for all to authenticated
  using ((select is_admin()) and (owner is null or owner = lower((select auth.jwt()) ->> 'email')))
  with check ((select is_admin()) and (owner is null or owner = lower((select auth.jwt()) ->> 'email')));

-- Her search by meaning takes private chats again, each one kept to its owner: a row with an owner
-- is found only by them (match_memory runs as the caller, so this policy filters it).
alter table mons_memory add column owner text;
alter table mons_memory drop constraint if exists mons_memory_kind_check;
alter table mons_memory add constraint mons_memory_kind_check check (kind in ('note', 'wa', 'lead', 'chat', 'mine'));
drop policy admins_read on mons_memory;
create policy admins_read on mons_memory for select to authenticated
  using ((select is_admin()) and (owner is null or owner = lower((select auth.jwt()) ->> 'email')));
alter table mons_index_state drop constraint if exists mons_index_state_kind_check;
alter table mons_index_state add constraint mons_index_state_kind_check check (kind in ('note', 'wa', 'lead', 'chat', 'mine'));
