-- The words inside each Library file, so the Library's search and Mons find a document by what it
-- says ("Pag-IBIG", "12B", a client's name), not only by its file name. The admin Worker's cron fills
-- `content` (admin/worker/library.js): null is not read yet, '' is read and has no text.
alter table library_files
  add column content text check (length(content) <= 300000),
  add column fts tsvector generated always as (to_tsvector('english', regexp_replace(file_name, '[._-]+', ' ', 'g') || ' ' || coalesce(content, ''))) stored;
create index library_files_fts on library_files using gin (fts);
create index library_files_unread on library_files (id) where content is null;

-- matches by what they say, best first, each with a few words around the match («like this»).
-- Security invoker (the default): row-level security still decides what can be found.
create function search_library(q text) returns table (id bigint, snippet text)
language sql stable set search_path = '' as $$
  select f.id, pg_catalog.ts_headline('english', coalesce(f.content, f.file_name), w.query, 'MaxFragments=1, MaxWords=22, MinWords=10, StartSel=«, StopSel=»')
  from public.library_files f, pg_catalog.websearch_to_tsquery('english', left(q, 200)) w(query)
  where f.fts @@ w.query
  order by pg_catalog.ts_rank(f.fts, w.query) desc
  limit 60
$$;
revoke execute on function search_library(text) from public, anon;
grant execute on function search_library(text) to authenticated;
