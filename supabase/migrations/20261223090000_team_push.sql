-- Push alerts for the owner / admins while SmartStock Pro is closed.
--
-- 1. push_subscriptions: one row per browser that asked for alerts. A person sees and
--    removes only their own rows; rows are added through push_subscribe().
-- 2. A trigger on biz_audit_log asks the team-push Edge Function to look at the log.
--    The request is queued (pg_net) and sent after the write is committed, so the
--    write never waits for it, and any error here is swallowed: a failed biz_* write
--    would stop the app's upload queue.
-- 3. push_claim() hands the function the new lines once per device, so a line is
--    never pushed twice.
--
-- Needs, outside this file: the team-push function deployed with JWT verification OFF
-- (it checks the secret made below), and the function secrets VAPID_PUBLIC_KEY and
-- VAPID_PRIVATE_KEY.
--
-- Undo: drop trigger trg_team_push on public.biz_audit_log;
--       drop function public.team_push_notify(), public.push_claim(text, text), public.push_subscribe(text, text, text);
--       drop table public.push_subscriptions; delete from vault.secrets where name = 'team_push_secret';

create extension if not exists pg_net with schema extensions;

-- Shared by the trigger and push_claim(); nobody needs to see or copy it
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'team_push_secret') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'team_push_secret', 'Proves to the team-push function that the database is calling');
  end if;
end $$;

create table if not exists public.push_subscriptions (
  endpoint   text primary key,          -- the address the browser's push service gave this device
  user_id    text not null references public.platform_users(id) on delete cascade,
  p256dh     text not null,             -- the device's keys: only it can read what is sent
  auth       text not null,
  last_id    bigint not null default 0, -- newest activity line already handled for this device
  created_at timestamptz not null default now(),
  -- The function sends to these addresses, so only the browsers' own push services are allowed
  constraint push_endpoint_host check (length(endpoint) < 1000 and endpoint ~
    '^https://([a-z0-9-]+\.)*(googleapis\.com|google\.com|push\.services\.mozilla\.com|push\.apple\.com|notify\.windows\.com)/'),
  constraint push_keys check (p256dh ~ '^[A-Za-z0-9_-]{87}$' and auth ~ '^[A-Za-z0-9_-]{22}$')
);
create index if not exists push_subscriptions_user on public.push_subscriptions (user_id);

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
grant select, delete on public.push_subscriptions to authenticated;
grant select, delete on public.push_subscriptions to service_role;
drop policy if exists own_push_select on public.push_subscriptions;
create policy own_push_select on public.push_subscriptions for select to authenticated
  using (user_id = (select auth.uid())::text);
drop policy if exists own_push_delete on public.push_subscriptions;
create policy own_push_delete on public.push_subscriptions for delete to authenticated
  using (user_id = (select auth.uid())::text);

-- Turn alerts on for this device. A browser has one address whoever is signed in, so the
-- row moves to the person signed in now. Starts from the newest line: nothing old is pushed.
create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid text := (select auth.uid())::text;
  biz text := public.my_business_id();
begin
  if uid is null or biz is null or not public.my_perm('view_audit_logs')
     or not exists (select 1 from public.platform_users u where u.id = uid and u.role in ('primary_admin', 'admin')) then
    raise exception 'Only the owner and admins can get team alerts.' using errcode = '42501';
  end if;
  insert into public.push_subscriptions as s (endpoint, user_id, p256dh, auth, last_id)
  values (p_endpoint, uid, p_p256dh, p_auth,
          coalesce((select max(a.id) from public.biz_audit_log a where a.business_id = biz), 0))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, last_id = excluded.last_id;
  -- ten devices each is plenty; the oldest go first
  delete from public.push_subscriptions s where s.user_id = uid and s.endpoint <> p_endpoint and s.endpoint not in (
    select x.endpoint from public.push_subscriptions x
     where x.user_id = uid and x.endpoint <> p_endpoint order by x.created_at desc limit 9);
end $$;
revoke all on function public.push_subscribe(text, text, text) from public, anon;
grant execute on function public.push_subscribe(text, text, text) to authenticated;

-- New activity → one queued call per transaction, and only if someone else is listening
create or replace function public.team_push_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('ssp.push_queued', true), '') = new.business_id then return null; end if;
  if not exists (select 1 from public.push_subscriptions s join public.platform_users u on u.id = s.user_id
                  where u.business_id = new.business_id and s.user_id is distinct from new.user_id) then
    return null;
  end if;
  perform net.http_post(
    url := 'https://ovbtqkpvhivqnnxojjwu.supabase.co/functions/v1/team-push',
    body := jsonb_build_object('business_id', new.business_id),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-push-secret',
      (select v.decrypted_secret from vault.decrypted_secrets v where v.name = 'team_push_secret')),
    timeout_milliseconds := 5000);
  perform set_config('ssp.push_queued', new.business_id, true);
  return null;
exception when others then
  return null;   -- an alert is never worth a lost sale
end $$;
revoke all on function public.team_push_notify() from public, anon, authenticated;
drop trigger if exists trg_team_push on public.biz_audit_log;
create trigger trg_team_push after insert on public.biz_audit_log
  for each row execute function public.team_push_notify();

-- For the team-push function only: the newest 100 lines (the same window the app looks at)
-- and the devices that have not had the latest one, which are then marked as done.
-- Null when the secret is wrong or there is nothing to send.
create or replace function public.push_claim(p_secret text, p_business text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  newest bigint;
  subs   jsonb;
begin
  if p_secret is null or not exists (select 1 from vault.decrypted_secrets v
      where v.name = 'team_push_secret' and v.decrypted_secret = p_secret) then
    return null;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('push:' || p_business, 0));   -- one claim at a time
  select max(a.id) into newest from public.biz_audit_log a where a.business_id = p_business;
  select jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth,
                                      'user_id', s.user_id, 'last_id', s.last_id)) into subs
    from public.push_subscriptions s join public.platform_users u on u.id = s.user_id
   where u.business_id = p_business and s.last_id < newest
     -- who may be alerted: same rule as TeamAlerts.isFor() and my_perm('view_audit_logs')
     and (u.role = 'primary_admin' or (u.role = 'admin' and u.status in ('active', 'pending_deletion')
          and case when jsonb_typeof(u.permissions) = 'object' and u.permissions ? 'view_audit_logs'
                   then coalesce(u.permissions->>'view_audit_logs', '') not in ('', 'false', '0', 'null')
                   else true end));
  if subs is null then return null; end if;
  update public.push_subscriptions s set last_id = newest
    from public.platform_users u
   where u.id = s.user_id and u.business_id = p_business and s.last_id < newest;
  return jsonb_build_object('subs', subs,
    'currency', (select b.data->>'currency' from public.biz_settings b where b.business_id = p_business limit 1),
    'rows', (select jsonb_agg(to_jsonb(r) order by r.id desc) from (
       select a.id, a.user_id, a.user_name, a.via, a.table_name, a.record_id, a.action, a.label, a.amount, a.changes
         from public.biz_audit_log a where a.business_id = p_business order by a.id desc limit 100) r));
end $$;
revoke all on function public.push_claim(text, text) from public, anon, authenticated;
grant execute on function public.push_claim(text, text) to service_role;
