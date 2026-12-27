-- Run once, AFTER the code that uses it is deployed (also in schema.sql; safe to
-- re-run). Before this runs the app works as it did; after it, a member can no
-- longer write these tables directly with their own token.
--
-- Records a member may read but not write. RLS lets each member touch their own
-- rows, but a member also holds a database token, so an own-row write policy means
-- "write anything": an account age that never leaves the trial, a graded call, or
-- a report that is then served to everyone who opens the same name. The server
-- writes these with the service role (lib/supabase/records.ts), which grants do
-- not limit.
revoke all on public.profiles, public.calls, public.daily_briefs, public.analyses,
  public.property_outlooks, public.watchlist, public.themes, public.properties
  from anon, authenticated;
grant select on public.profiles, public.calls, public.daily_briefs, public.property_outlooks to authenticated;
grant select, delete on public.analyses, public.themes, public.properties to authenticated;
-- Following a name is counted against the plan, so the server adds it. The app
-- still updates and removes a member's own rows as the member.
grant select, update, delete on public.watchlist to authenticated;

-- To check: every row should say false.
--   select t, has_table_privilege('authenticated', 'public.' || t, 'insert') as can_insert,
--          has_table_privilege('anon', 'public.' || t, 'select') as anon_can_read
--   from unnest(array['profiles','calls','daily_briefs','analyses','property_outlooks','watchlist','themes','properties']) t;
