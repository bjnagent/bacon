-- Run once, AFTER the code that uses it is deployed (also in schema.sql; safe to
-- re-run). Before this runs the app works as it did; after it, a member can no
-- longer write to the database directly with their own token.
--
-- A member's token reads their own rows and removes some of them. It writes
-- nothing: an own-row write policy means "write anything, in any amount", such as
-- an account age that never leaves the trial, a graded call, a report that is then
-- served to everyone who opens the same name, or a million rows. The server writes
-- with the service role (lib/supabase/records.ts), which grants do not limit.
revoke all on public.profiles, public.settings, public.watchlist, public.themes,
  public.scout_picks, public.news_items, public.chat_messages, public.user_events,
  public.daily_briefs, public.calls, public.analyses, public.properties,
  public.property_outlooks, public.device_tokens
  from anon, authenticated;
grant select on public.profiles, public.settings, public.scout_picks, public.news_items,
  public.chat_messages, public.user_events, public.daily_briefs, public.calls,
  public.property_outlooks to authenticated;
grant select, delete on public.watchlist, public.themes, public.analyses,
  public.properties, public.device_tokens to authenticated;
revoke execute on function public.replace_scout_picks(uuid, text[], jsonb) from authenticated;
revoke execute on function public.replace_news(uuid, jsonb) from authenticated;

-- The one thing a member's token still writes is their own allowance counter, so
-- it takes only the names the app counts under, and today's refunds.
create or replace function public.is_plan_counter(p_feature text)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(p_feature ~ '^(trial:)?(analysis|deep|chat|sweep|update)$'
    or p_feature = 'refund:' || to_char(now() at time zone 'utc', 'YYYY-MM-DD'), false);
$$;
revoke execute on function public.is_plan_counter(text) from public, anon;
grant  execute on function public.is_plan_counter(text) to authenticated, service_role;

create or replace function public.consume_feature(p_feature text, p_limit int)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_used int;
  v_period date := date_trunc('month', now() at time zone 'utc')::date;
begin
  if auth.uid() is null or p_limit is null or p_limit <= 0 or not public.is_plan_counter(p_feature) then return -1; end if;
  insert into public.feature_usage (user_id, feature, period_start, used)
    values (auth.uid(), p_feature, v_period, 1)
    on conflict (user_id, feature, period_start) do update
      set used = public.feature_usage.used + 1
      where public.feature_usage.used < p_limit
    returning used into v_used;
  if v_used is null then return -1; end if;
  return p_limit - v_used;
end;
$$;
revoke execute on function public.consume_feature(text, int) from public, anon;
grant  execute on function public.consume_feature(text, int) to authenticated;

-- To check: every row should say false.
--   select t, has_table_privilege('authenticated', 'public.' || t, 'insert') as can_insert,
--          has_table_privilege('authenticated', 'public.' || t, 'update') as can_update,
--          has_table_privilege('anon', 'public.' || t, 'select') as anon_can_read
--   from unnest(array['profiles','settings','watchlist','themes','scout_picks','news_items','chat_messages',
--     'user_events','daily_briefs','calls','analyses','properties','property_outlooks','device_tokens']) t;
