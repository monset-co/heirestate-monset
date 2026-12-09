-- Library files get tags (what kind of paper it is: Contract to Sell, Authority to Sell, Proposal…;
-- the list is admin/src/doctags.js) and can be filed under a property in the Inventory or a listing,
-- so each property has its own folder of papers. Each property's own photos live here too, as a
-- third shelf, under photos/<inventory id>/.
-- ponytail: a deleted property's files just lose their link; its photos then stay in the bucket
-- unseen. Clear them with the property if storage ever matters.
alter table library_files
  add column tags text[] not null default '{}' check (cardinality(tags) <= 12),
  add column inventory_id bigint references inventory (id) on delete set null,
  add column listing_id bigint references listings (id) on delete set null,
  drop constraint library_files_shelf_check,
  add constraint library_files_shelf_check check (shelf in ('documents', 'presentations', 'photos')),
  drop constraint library_files_file_path_check,
  add constraint library_files_file_path_check check (file_path ~ '^(documents|presentations|photos)/');

create index library_files_inventory on library_files (inventory_id) where inventory_id is not null;
create index library_files_listing on library_files (listing_id) where listing_id is not null;
create index library_files_tags on library_files using gin (tags);
