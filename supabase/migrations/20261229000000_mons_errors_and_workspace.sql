-- When Mons fails, it's kept (admin/worker/mons.js logProblem): the step she was at, the error, the
-- tools that ran and how long they took, so "what went wrong?" has an answer. Written by the Worker
-- with its secret key; each person reads only their own. The cron keeps 30 days.
create table mons_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  email text not null,
  stage text,
  error text check (length(error) <= 4000),
  question text check (length(question) <= 500),
  detail jsonb not null default '{}'
);
create index mons_errors_email_at on mons_errors (email, at desc);
alter table mons_errors enable row level security;
create policy own on mons_errors for select to authenticated
  using ((select is_admin()) and email = lower((select auth.jwt()) ->> 'email'));

-- Mons' workspace: her notes for a long task (the plan, progress, lists of ids), one set per person,
-- kept between messages. The cron wipes a note 24 hours after its last change.
create table mons_workspace (
  email text not null default lower(auth.jwt() ->> 'email'),
  name text not null check (length(btrim(name)) between 1 and 100),
  body text not null default '' check (length(body) <= 200000),
  updated_at timestamptz not null default now(),
  primary key (email, name)
);
alter table mons_workspace enable row level security;
create policy own on mons_workspace for all to authenticated
  using ((select is_admin()) and email = lower((select auth.jwt()) ->> 'email'))
  with check ((select is_admin()) and email = lower((select auth.jwt()) ->> 'email'));
