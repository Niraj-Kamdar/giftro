-- The admin grid sorts by signup date and the stats chart groups by it, both
-- new read paths — `created_at` had no index before either existed.
CREATE INDEX profile_by_created_at ON profile (created_at);
