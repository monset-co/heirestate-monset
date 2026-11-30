-- What Mons spends outside a chat reply (a listing's website card, admin/worker/mons.js card), so
-- it counts toward her monthly cap like her messages do. Written by the Worker with the service
-- key: no policies, so no one signed in can add, change or remove a row.
create table mons_spend (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  tokens integer not null check (tokens >= 0),
  what text not null check (length(what) <= 200), -- e.g. "website card: 2BR with balcony"
  by_email text check (length(by_email) <= 320)
);
alter table mons_spend enable row level security;
revoke all on mons_spend from anon, authenticated;

-- the month's total, chats and the rest. Security definer: it counts every chat, private ones
-- included (which the asker can't read), and gives back only the number.
create or replace function mons_tokens_this_month() returns bigint
language sql stable security definer set search_path = '' as $$
  select
    (select coalesce(sum(tokens), 0) from public.mons_messages
      where created_at >= date_trunc('month', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila')
  + (select coalesce(sum(tokens), 0) from public.mons_spend
      where at >= date_trunc('month', now() at time zone 'Asia/Manila') at time zone 'Asia/Manila')
$$;
revoke execute on function mons_tokens_this_month() from public, anon;
grant execute on function mons_tokens_this_month() to authenticated;
