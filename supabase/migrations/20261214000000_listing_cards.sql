-- A listing's card picture for the websites' carousels. Mons lays it out from the listing's facts and
-- photos (admin/worker/mons.js card) as a design in mons-uploads, kept in card_draft until someone
-- approves it on the listing; approving saves it as a picture in listing-photos (card_key). The
-- public only ever see the approved picture, and only while the listing is public.
alter table listings
  add column card_key text check (card_key ~ '^\d+/[0-9a-f-]{36}\.(webp|jpg)$'),
  add column card_draft text check (length(card_draft) <= 300);

-- public_listings() also gives the card (its return type changes, so it's made again)
drop function public_listings(text);
create function public_listings(p_project text default null)
returns table (slug text, title text, type text, project text, location text, price_min bigint, price_max bigint,
               unit_type text, floor_area numeric, status text, updated_at timestamptz, cover text, card text)
language sql stable security definer set search_path = '' as $$
  select l.slug, l.title, l.type, l.project, l.location, l.price_min, l.price_max, l.unit_type, l.floor_area, l.status, l.updated_at,
    (select p.storage_key from public.listing_photos p where p.listing_id = l.id order by p.sort, p.id limit 1),
    l.card_key
  from public.listings l
  where public.is_public(l) and (p_project is null or l.project = p_project)
  order by l.published_at desc
$$;
revoke execute on function public_listings(text) from public;
grant execute on function public_listings(text) to anon, authenticated;

-- a public listing's card can be read like its photos
create or replace function photo_is_public(p_key text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.listing_photos p join public.listings l on l.id = p.listing_id
    where p.storage_key = p_key and public.is_public(l)
  ) or exists (
    select 1 from public.listings l where l.card_key = p_key and public.is_public(l)
  )
$$;
