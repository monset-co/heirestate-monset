-- Featured: an agent marks a listing to come first on the sites (the home page's row and each
-- /listings page), with a "Featured" mark. It only shows while the listing is public (is_public).
alter table listings add column featured boolean not null default false;

-- public_listings() gives `featured` and puts those first (its return type changes, so it's made again)
drop function public_listings(text);
create function public_listings(p_project text default null)
returns table (slug text, title text, type text, project text, location text, price_min bigint, price_max bigint,
               unit_type text, floor_area numeric, status text, updated_at timestamptz, cover text, card text, featured boolean)
language sql stable security definer set search_path = '' as $$
  select l.slug, l.title, l.type, l.project, l.location, l.price_min, l.price_max, l.unit_type, l.floor_area, l.status, l.updated_at,
    (select p.storage_key from public.listing_photos p where p.listing_id = l.id order by p.sort, p.id limit 1),
    l.card_key, l.featured
  from public.listings l
  where public.is_public(l) and (p_project is null or l.project = p_project)
  order by l.featured desc, l.published_at desc
$$;
revoke execute on function public_listings(text) from public;
grant execute on function public_listings(text) to anon, authenticated;
