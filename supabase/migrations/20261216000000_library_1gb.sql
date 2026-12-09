-- The Library takes files up to 1 GB (was 50 MB). The project's global storage upload limit
-- (Dashboard > Storage > Settings) must be at least this, or Supabase still refuses them.
update storage.buckets set file_size_limit = 1073741824 where id = 'library';
