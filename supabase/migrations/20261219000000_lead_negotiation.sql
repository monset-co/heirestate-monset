-- A new lead stage, Negotiation, between Viewing and Reserved: terms and price being worked out.
-- It's an open stage; going back to it from Reserved stops the papers clock, like the stages before.
alter table leads drop constraint leads_stage_check,
  add constraint leads_stage_check check (stage in ('new', 'contacted', 'viewing', 'negotiation', 'reserved', 'closed', 'lost'));

create or replace function leads_reserved() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.stage = 'reserved' and (tg_op = 'INSERT' or old.stage is distinct from 'reserved') and new.reserved_at is null then
    new.reserved_at := now();
  elsif new.stage in ('new', 'contacted', 'viewing', 'negotiation') then
    new.reserved_at := null;
  end if;
  return new;
end $$;
