-- Server activity log that nobody can edit (Phase 1 of the access-control plan).
--
-- Every add, change and delete of business records is written to biz_audit_log by
-- the database itself, with who did it. The app cannot write, change or delete
-- log lines (no grants, row security with no policies, and a trigger that refuses
-- UPDATE / DELETE / TRUNCATE). It reads them through audit_log_list(), which needs
-- the "View Audit Logs" permission.
--
-- Each line carries a fingerprint (sha256) of its own content plus the line before
-- it in the same business. Changing or removing a line directly in the database
-- breaks the chain, and audit_log_verify() reports where.
--
-- What is logged:
--   * biz_sales, payments, expenses, payroll, cash entries, closings, customers,
--     products, employees, suppliers, supplier bills, purchase orders, quotations,
--     goods received, allocations, monthly statements, shipments, settings
--   * platform_users: joining, leaving, and changes to role, access or status
-- Not logged: changes that only touch timestamps; a customer's running totals;
-- stock levels moved by server functions such as record_sale (the sale itself is
-- logged). Changes the permission or day-lock checks refused never happen, so
-- they are not in the log either.

create table if not exists public.biz_audit_log (
  id          bigint generated always as identity primary key,
  business_id text        not null,
  at          timestamptz not null default clock_timestamp(),
  user_id     text,
  user_name   text,
  user_role   text,
  via         text        not null,   -- 'app' (a signed-in user) or 'server' (functions, dashboard)
  table_name  text        not null,
  record_id   text        not null,
  action      text        not null,   -- add · change · delete · restore · remove
  label       text,
  amount      numeric,
  changes     jsonb,                  -- change: {key: [before, after]} · add/remove: key fields
  prev_hash   text,
  hash        text        not null
);
create index if not exists biz_audit_log_biz_id on public.biz_audit_log (business_id, id desc);
create index if not exists biz_audit_log_record on public.biz_audit_log (business_id, table_name, record_id);

alter table public.biz_audit_log enable row level security;   -- and no policies: no direct access
revoke all on public.biz_audit_log from public, anon, authenticated;

create or replace function public.guard_audit_log_readonly() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- the log goes with its business when the business is deleted (see trg_audit_purge)
  if tg_op = 'DELETE' then
    if not exists (select 1 from public.platform_businesses b where b.id = old.business_id) then
      return old;
    end if;
  end if;
  raise exception 'The activity log can''t be changed or deleted.' using errcode = '42501';
end $$;
drop trigger if exists trg_audit_log_readonly on public.biz_audit_log;
create trigger trg_audit_log_readonly before update or delete on public.biz_audit_log
  for each row execute function public.guard_audit_log_readonly();
drop trigger if exists trg_audit_log_no_truncate on public.biz_audit_log;
create trigger trg_audit_log_no_truncate before truncate on public.biz_audit_log
  for each statement execute function public.guard_audit_log_readonly();

-- The text a line's fingerprint is made from
create or replace function public._audit_hash_text(l public.biz_audit_log)
returns text language sql immutable set search_path = '' as $$
  select concat_ws('|', coalesce(l.prev_hash, ''), l.business_id,
    to_char(l.at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
    coalesce(l.user_id, ''), coalesce(l.user_name, ''), coalesce(l.user_role, ''), l.via,
    l.table_name, l.record_id, l.action, coalesce(l.label, ''), coalesce(l.amount::text, ''),
    coalesce(l.changes::text, ''));
$$;

-- Big values (photos, long lists) are shown as '[changed]' instead of copied
create or replace function public._audit_val(v jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select case when v is null then null
              when length(v::text) > 600 then to_jsonb('[changed]'::text)
              else v end;
$$;

-- {key: [before, after]} for the keys that changed, timestamps left out
create or replace function public._audit_diff(o jsonb, n jsonb, skip text[] default '{}')
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(k, jsonb_build_array(public._audit_val(o->k), public._audit_val(n->k))), '{}'::jsonb)
    from (select jsonb_object_keys(coalesce(o, '{}')) k union select jsonb_object_keys(coalesce(n, '{}'))) keys
   where (o->k) is distinct from (n->k)
     and k not in ('updatedAt', '_updatedAt', 'updated_at', 'last_login_at', 'last_active_at')
     and not (k = any(skip));
$$;

-- Writes one line. Only the audit triggers may call it (pg_trigger_depth), so a
-- signed-in user can't write lines of their own through the API.
create or replace function public._audit_write(
  p_via text, p_business text, p_table text, p_record text, p_action text,
  p_label text, p_amount numeric, p_changes jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  l    public.biz_audit_log;
  un   text;
  ur   text;
  uid  text := (select auth.uid())::text;
begin
  if pg_trigger_depth() < 1 then
    raise exception 'The activity log is written by the database only.' using errcode = '42501';
  end if;
  if p_business is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('audit:' || p_business, 0));   -- one chain per business
  if uid is not null then
    select name, role into un, ur from public.platform_users where id = uid limit 1;
  end if;
  l.business_id := p_business;
  l.at          := clock_timestamp();
  l.user_id     := uid;
  l.user_name   := un;
  l.user_role   := ur;
  l.via         := p_via;
  l.table_name  := p_table;
  l.record_id   := coalesce(p_record, '');
  l.action      := p_action;
  l.label       := left(p_label, 200);
  l.amount      := p_amount;
  l.changes     := p_changes;
  select a.hash into l.prev_hash from public.biz_audit_log a
   where a.business_id = p_business order by a.id desc limit 1;
  l.hash := encode(sha256(convert_to(public._audit_hash_text(l), 'UTF8')), 'hex');
  insert into public.biz_audit_log (business_id, at, user_id, user_name, user_role, via, table_name,
                                    record_id, action, label, amount, changes, prev_hash, hash)
  values (l.business_id, l.at, l.user_id, l.user_name, l.user_role, l.via, l.table_name,
          l.record_id, l.action, l.label, l.amount, l.changes, l.prev_hash, l.hash);
end $$;
revoke all on function public._audit_write(text, text, text, text, text, text, numeric, jsonb) from public, anon;
grant execute on function public._audit_write(text, text, text, text, text, text, numeric, jsonb) to authenticated;

create or replace function public._audit_num(v text)
returns numeric language sql immutable set search_path = '' as $$
  select case when v ~ '^\s*-?[0-9]+(\.[0-9]+)?\s*$' then v::numeric end;
$$;

-- Is this business being deleted? (its records are then removed without logging)
create or replace function public._audit_purging(p_via text, p_business text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_via = 'server' and not exists (
    select 1 from public.platform_businesses b where b.id = p_business and coalesce(b.status, '') <> 'pending_deletion');
$$;
revoke all on function public._audit_purging(text, text) from public, anon;
grant execute on function public._audit_purging(text, text) to authenticated;   -- the audit triggers run as the caller

-- AFTER trigger for the biz_* tables (id, business_id, data, deleted; biz_settings has no id or deleted)
-- The audit triggers run as the caller (no security definer): current_user is
-- 'authenticated' for a signed-in user of the app, anything else for server
-- functions such as record_sale, the dashboard and scheduled jobs.
create or replace function public.audit_biz_row() returns trigger
language plpgsql set search_path = '' as $$
declare
  via    text := case when current_user = 'authenticated' then 'app' else 'server' end;
  t      text := regexp_replace(tg_table_name, '^biz_', '');
  rn     jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  ro     jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  r      jsonb := coalesce(rn, ro);
  biz    text := r->>'business_id';
  d      jsonb := coalesce(r->'data', '{}'::jsonb);
  act    text;
  diff   jsonb;
  skip   text[] := '{}';
begin
  if tg_op = 'INSERT' then
    act := case when coalesce((rn->>'deleted')::boolean, false) then 'remove' else 'add' end;
    diff := jsonb_strip_nulls(jsonb_build_object(
      'date', d->'date', 'customer', d->'customer', 'payment', d->'payment', 'method', d->'method',
      'category', d->'category', 'type', d->'type', 'account', d->'account', 'saleId', d->'saleId',
      'price', d->'price', 'cost', d->'cost', 'qty', d->'qty', 'status', d->'status',
      'afterClosing', d->'afterClosing'));
    if diff = '{}'::jsonb then diff := null; end if;
  elsif tg_op = 'DELETE' then
    if public._audit_purging(via, biz) then return null; end if;
    act := 'remove';
  else
    if coalesce((ro->>'deleted')::boolean, false) <> coalesce((rn->>'deleted')::boolean, false) then
      act := case when (rn->>'deleted')::boolean then 'delete' else 'restore' end;
    else
      act := 'change';
    end if;
    if t = 'customers' then skip := array['totalSpent', 'purchases', 'lastPurchase', 'lastVisit']; end if;
    if t = 'products' and via = 'server' then skip := array['qty', 'locQty', 'status']; end if;
    diff := public._audit_diff(ro->'data', rn->'data', skip);
    if act = 'change' and diff = '{}'::jsonb then return null; end if;   -- nothing worth logging
    if diff = '{}'::jsonb then diff := null; end if;
  end if;

  perform public._audit_write(via, biz, t, coalesce(r->>'id', 'settings'), act,
    coalesce(d->>'invoiceNo', d->>'name', d->>'description', d->>'label', d->>'customer',
             d->>'note', d->>'category', d->>'type', d->>'status'),
    coalesce(public._audit_num(d->>'total'), public._audit_num(d->>'amount'), public._audit_num(d->>'netPay')),
    diff);
  return null;
end $$;

-- Team members: joining, leaving, role / access / status
create or replace function public.audit_platform_user() returns trigger
language plpgsql set search_path = '' as $$
declare
  via text := case when current_user = 'authenticated' then 'app' else 'server' end;
  o jsonb := case when tg_op <> 'INSERT' then jsonb_build_object('role', old.role, 'status', old.status,
               'permissions', old.permissions, 'business_id', old.business_id) end;
  n jsonb := case when tg_op <> 'DELETE' then jsonb_build_object('role', new.role, 'status', new.status,
               'permissions', new.permissions, 'business_id', new.business_id) end;
  diff jsonb;
begin
  if tg_op = 'UPDATE' then
    diff := public._audit_diff(o, n);
    if diff = '{}'::jsonb then return null; end if;
  elsif tg_op = 'DELETE' and public._audit_purging(via, old.business_id) then
    return null;
  end if;
  perform public._audit_write(via, coalesce(new.business_id, old.business_id), 'team', coalesce(new.id, old.id),
    case tg_op when 'INSERT' then 'add' when 'DELETE' then 'remove' else 'change' end,
    coalesce(new.name, old.name, new.email, old.email), null,
    case tg_op when 'UPDATE' then diff when 'INSERT' then n else o end);
  -- a member moved to another business also shows in the new one's log
  if tg_op = 'UPDATE' and new.business_id is distinct from old.business_id and new.business_id is not null and old.business_id is not null then
    perform public._audit_write(via, new.business_id, 'team', new.id, 'add', coalesce(new.name, new.email), null, n);
  end if;
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['biz_sales','biz_payments','biz_expenses','biz_payroll','biz_cash_entries',
    'biz_closings','biz_customers','biz_products','biz_employees','biz_suppliers','biz_supplier_bills',
    'biz_purchase_orders','biz_quotations','biz_grns','biz_allocations','biz_monthly_statements',
    'biz_shipments','biz_settings']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists trg_9_audit on public.%I', t);
      execute format('create trigger trg_9_audit after insert or update or delete on public.%I
                      for each row execute function public.audit_biz_row()', t);
    end if;
  end loop;
end $$;
drop trigger if exists trg_9_audit on public.platform_users;
create trigger trg_9_audit after insert or update or delete on public.platform_users
  for each row execute function public.audit_platform_user();

-- When a business is deleted, its log goes with it
create or replace function public.audit_purge_business() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.biz_audit_log where business_id = old.id;
  return null;
end $$;
drop trigger if exists trg_audit_purge on public.platform_businesses;
create trigger trg_audit_purge after delete on public.platform_businesses
  for each row execute function public.audit_purge_business();
revoke all on function public.audit_purge_business() from public, anon, authenticated;   -- fired by its trigger only

-- Reading the log: newest first, 100 at a time (p_before = the last id already shown)
create or replace function public.audit_log_list(p_before bigint default null, p_limit int default 100,
                                                 p_table text default null, p_record text default null)
returns setof public.biz_audit_log language plpgsql stable security definer set search_path = '' as $$
declare biz text := public.my_business_id();
begin
  if biz is null or not public.my_perm('view_audit_logs') then
    raise exception 'You don''t have permission to view the activity log.' using errcode = '42501';
  end if;
  return query
    select * from public.biz_audit_log a
     where a.business_id = biz
       and (p_before is null or a.id < p_before)
       and (p_table is null or a.table_name = p_table)
       and (p_record is null or a.record_id = p_record)
     order by a.id desc
     limit least(greatest(coalesce(p_limit, 100), 1), 500);
end $$;
revoke all on function public.audit_log_list(bigint, int, text, text) from public, anon;
grant execute on function public.audit_log_list(bigint, int, text, text) to authenticated;

-- Check the fingerprint chain of this business's log
create or replace function public.audit_log_verify()
returns table (ok boolean, checked bigint, first_bad_id bigint)
language plpgsql stable security definer set search_path = '' as $$
declare
  biz  text := public.my_business_id();
  l    public.biz_audit_log;
  prev text := null;
  n    bigint := 0;
begin
  if biz is null or not public.my_perm('view_audit_logs') then
    raise exception 'You don''t have permission to view the activity log.' using errcode = '42501';
  end if;
  for l in select * from public.biz_audit_log a where a.business_id = biz order by a.id loop
    n := n + 1;
    if l.prev_hash is distinct from prev
       or l.hash <> encode(sha256(convert_to(public._audit_hash_text(l), 'UTF8')), 'hex') then
      ok := false; checked := n; first_bad_id := l.id; return next; return;
    end if;
    prev := l.hash;
  end loop;
  ok := true; checked := n; first_bad_id := null; return next;
end $$;
revoke all on function public.audit_log_verify() from public, anon;
grant execute on function public.audit_log_verify() to authenticated;
