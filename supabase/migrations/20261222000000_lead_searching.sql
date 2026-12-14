-- A new lead stage, "Looking / in search", between Contacted and Viewing: the team is hunting for a
-- property that fits them. It's an open stage; going back to it from Reserved stops the papers clock.
alter table leads drop constraint leads_stage_check,
  add constraint leads_stage_check check (stage in ('new', 'contacted', 'searching', 'viewing', 'negotiation', 'reserved', 'closed', 'lost'));

create or replace function leads_reserved() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.stage = 'reserved' and (tg_op = 'INSERT' or old.stage is distinct from 'reserved') and new.reserved_at is null then
    new.reserved_at := now();
  elsif new.stage in ('new', 'contacted', 'searching', 'viewing', 'negotiation') then
    new.reserved_at := null;
  end if;
  return new;
end $$;

-- Stop on a question to Mons: the page gives each question an id (run) and Stop names it, so a
-- late Stop can't end the next answer and one pressed before the question is saved isn't lost. Her
-- Worker checks between steps, ends there, and still saves what she had already done (so its Undo
-- stays). Only the Worker, with the secret key, touches it: no policies.
create table mons_stops (
  run uuid primary key,
  email text not null,
  at timestamptz not null default now()
);
alter table mons_stops enable row level security;

-- Library search inside files, by the start of words too: "pag-ib" finds Pag-IBIG and "avid" finds
-- Avida while it's still being typed (websearch_to_tsquery wanted whole words). Every word must be
-- there; anything not a letter or digit only separates words, so no input can break the query.
create or replace function search_library(q text) returns table (id bigint, snippet text)
language sql stable set search_path = '' as $$
  with w as (
    select pg_catalog.to_tsquery('english', pg_catalog.string_agg(t || ':*', ' & ')) as query
    from pg_catalog.regexp_split_to_table(pg_catalog.lower(pg_catalog.left(q, 200)), '[^[:alnum:]]+') as t
    where t <> ''
  )
  select f.id, pg_catalog.ts_headline('english', coalesce(f.content, f.file_name), w.query, 'MaxFragments=1, MaxWords=22, MinWords=10, StartSel=«, StopSel=»')
  from public.library_files f, w
  where w.query is not null and f.fts @@ w.query
  order by pg_catalog.ts_rank(f.fts, w.query) desc
  limit 60
$$;
revoke execute on function search_library(text) from public, anon;
grant execute on function search_library(text) to authenticated;
