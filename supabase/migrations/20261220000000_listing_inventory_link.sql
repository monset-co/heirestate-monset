-- A website listing knows the inventory property it was made from. Before, the two were matched by
-- the listing's address ending in "-<property id>", which a hand-made "…-tower-2" also matched
-- (Share sent the wrong property's link) and a renamed draft didn't (a second draft got made).
alter table listings add column inventory_id bigint references inventory (id) on delete set null;
create unique index listings_inventory_id on listings (inventory_id) where inventory_id is not null;

-- the drafts "Put on the websites" made so far: no project, an address ending in the property's id.
-- The newest listing wins where one property matches more than one.
update listings l
set inventory_id = m.inv
from (
  select distinct on (i.id) i.id as inv, l2.id as lid
  from inventory i
  join listings l2 on l2.slug ~ ('-' || i.id || '$') and l2.project is null
  order by i.id, l2.id desc
) m
where l.id = m.lid;
