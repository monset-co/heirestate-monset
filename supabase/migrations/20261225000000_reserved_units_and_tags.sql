-- A lead's budget as a range: the least they'd spend, beside the most (budget_max). Matches outside
-- it count against the budget (admin/src/match.js).
alter table leads add column budget_min bigint check (budget_min >= 0),
  add constraint budget_range check (budget_min is null or budget_max is null or budget_min <= budget_max);

-- The Library's tags, editable by the team (they were fixed in admin/src/doctags.js, which now only
-- seeds this). Grouped as the tag picker shows them; sort orders the groups and the tags in them.
create table doc_tags (
  name text primary key check (name = btrim(name) and length(name) between 1 and 60 and position(',' in name) = 0),
  grp text not null check (length(btrim(grp)) between 1 and 60),
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index doc_tags_name_ci on doc_tags (lower(name));
alter table doc_tags enable row level security;
create policy admins on doc_tags for all to authenticated using ((select is_admin())) with check ((select is_admin()));
insert into doc_tags (name, grp, sort) values
  ('Contract to Sell', 'Contracts', 10),
  ('Deed of Absolute Sale', 'Contracts', 20),
  ('Deed of Conditional Sale', 'Contracts', 30),
  ('Deed of Assignment', 'Contracts', 40),
  ('Lease Contract', 'Contracts', 50),
  ('Reservation Agreement', 'Contracts', 60),
  ('Memorandum of Agreement', 'Contracts', 70),
  ('Special Power of Attorney', 'Contracts', 80),
  ('Authority to Sell', 'Brokerage', 90),
  ('Exclusive Authority to Sell', 'Brokerage', 100),
  ('Authority to Lease', 'Brokerage', 110),
  ('Brokerage Agreement', 'Brokerage', 120),
  ('Co-brokerage Agreement', 'Brokerage', 130),
  ('Commission Agreement', 'Brokerage', 140),
  ('Proposal', 'Proposals and offers', 150),
  ('Letter of Intent', 'Proposals and offers', 160),
  ('Offer to Purchase', 'Proposals and offers', 170),
  ('Sample Computation', 'Proposals and offers', 180),
  ('Price List', 'Proposals and offers', 190),
  ('Payment Scheme', 'Proposals and offers', 200),
  ('Title (TCT/CCT)', 'Title and taxes', 210),
  ('Tax Declaration', 'Title and taxes', 220),
  ('Real Property Tax Receipt', 'Title and taxes', 230),
  ('Certificate Authorizing Registration', 'Title and taxes', 240),
  ('Capital Gains Tax and DST', 'Title and taxes', 250),
  ('Floor Plan', 'The property', 260),
  ('Brochure', 'The property', 270),
  ('Appraisal', 'The property', 280),
  ('Inspection or Turnover Checklist', 'The property', 290),
  ('Dues Clearance', 'The property', 300),
  ('Building Permit or Occupancy', 'The property', 310),
  ('Valid ID', 'Client and payments', 320),
  ('Proof of Income', 'Client and payments', 330),
  ('Official or Acknowledgement Receipt', 'Client and payments', 340),
  ('Statement of Account', 'Client and payments', 350),
  ('Bank or Pag-IBIG Loan Papers', 'Client and payments', 360),
  ('Form', 'Other', 370),
  ('Report', 'Other', 380),
  ('Correspondence', 'Other', 390)
;

-- A tag deleted: off the list and off every file that had it, in one go. Gives back the files it
-- was on, so Undo (doc_tag_restore) can put it back on exactly those. Row-level security still applies.
create function doc_tag_delete(p_name text) returns bigint[]
language plpgsql set search_path = '' as $$
declare ids bigint[];
begin
  select coalesce(array_agg(id), '{}') into ids from public.library_files where p_name = any(tags);
  update public.library_files set tags = pg_catalog.array_remove(tags, p_name) where id = any(ids);
  delete from public.doc_tags where name = p_name;
  return ids;
end $$;
create function doc_tag_restore(p_name text, p_grp text, p_sort integer, p_ids bigint[]) returns void
language plpgsql set search_path = '' as $$
begin
  insert into public.doc_tags (name, grp, sort) values (p_name, p_grp, p_sort) on conflict do nothing;
  update public.library_files set tags = pg_catalog.array_append(tags, p_name)
  where id = any(p_ids) and not (p_name = any(tags)) and pg_catalog.cardinality(tags) < 12;
end $$;
revoke execute on function doc_tag_delete(text), doc_tag_restore(text, text, integer, bigint[]) from public, anon;
grant execute on function doc_tag_delete(text), doc_tag_restore(text, text, integer, bigint[]) to authenticated;

-- The unit a lead reserved, from the Inventory: shown on the lead as its card, and the lead on the
-- unit's card; papers added on the lead also go on the unit (admin/src/pages/FilesTab.jsx).
alter table leads add column inventory_id bigint references inventory (id) on delete set null;
create index leads_inventory on leads (inventory_id) where inventory_id is not null;
