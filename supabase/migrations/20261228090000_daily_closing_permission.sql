-- "Daily Closing" permission: the owner chooses in Team & Access who may close a day.
-- Same rule as PAGE_ACCESS.closing and ROLE_PRESETS in assets/js/rbac.js.
--   * On for the owner, admin, accountant and sales employee; off for store manager and viewer.
--   * The owner can switch it per person (platform_users.permissions).
--   * A closing from someone without it is quietly ignored, not refused with an error:
--     an error would stop everything queued after it on that device from syncing.
--   * Approving and reopening still also need approve_transactions.
-- Only functions are replaced. No table, trigger or saved record changes.
-- Run this BEFORE releasing the app version that shows the tick box.

-- ── Role defaults: adds daily_closing ──────────────────────────────────────
create or replace function public.my_perm(p_perm text)
 returns boolean
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  u record;
begin
  select role, status, permissions into u
    from public.platform_users where id = (auth.uid())::text limit 1;
  if not found then return false; end if;
  if u.role = 'primary_admin' then return true; end if;
  if coalesce(u.status, '') not in ('active', 'pending_deletion') then return false; end if;
  if u.permissions is not null and jsonb_typeof(u.permissions) = 'object' and u.permissions ? p_perm then
    return coalesce(u.permissions->>p_perm, '') not in ('', 'false', '0', 'null');
  end if;
  -- Keep in step with ROLE_PRESETS in assets/js/rbac.js
  return p_perm = any (case u.role
    when 'admin' then array[
      'create_sales','edit_sales','delete_sales',
      'create_products','edit_products','delete_products',
      'manage_inventory','manage_customers','manage_suppliers',
      'manage_payroll','manage_users',
      'view_reports','export_reports','view_financial',
      'view_cost_profit','view_salaries',
      'manage_expenses','approve_transactions','daily_closing',
      'create_quotations','manage_purchases',
      'access_settings','access_ai',
      'manage_branches','view_audit_logs']
    when 'accountant' then array[
      'view_reports','export_reports','view_financial',
      'view_cost_profit','view_salaries',
      'manage_expenses','manage_payroll','create_quotations','access_ai','daily_closing']
    when 'store_manager' then array[
      'create_products','edit_products','manage_inventory',
      'manage_suppliers','manage_purchases','view_reports','create_quotations',
      'view_cost_profit']
    when 'sales_employee' then array['create_sales','create_quotations','manage_customers','daily_closing']
    when 'viewer' then array['view_reports','view_financial','view_audit_logs',
      'view_cost_profit','view_salaries']
    else array[]::text[] end);
end $function$;

-- ── Closings: only people with Daily Closing may write them ────────────────
create or replace function public.guard_biz_closing_write()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  -- Without "Daily Closing" nothing is saved, not even by someone who may approve
  if not public.my_perm('daily_closing') then
    if tg_op = 'INSERT' then return null; end if;
    return old;
  end if;
  if public.my_can_approve() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- Only an approver can save a day as approved.
    if new.data->>'status' = 'approved' then
      new.data := jsonb_set(new.data, '{status}', '"closed"');
    end if;
    return new;
  end if;

  -- UPDATE by someone who cannot approve
  if coalesce(old.data->>'status', '') in ('closed', 'approved') then
    return old;   -- locked: keep the row exactly as it was
  end if;
  if new.data->>'status' = 'approved' then
    return old;
  end if;
  return new;
end;
$$;

-- ── Cash entries: a closing's own entries now follow Daily Closing ─────────
-- (was: anyone who may create or edit sales)
create or replace function public.guard_biz_cash_entries() returns trigger
language plpgsql set search_path = '' as $$
declare
  d jsonb := coalesce(new.data, old.data);
  allowed text[];
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;
  if tg_op = 'UPDATE' and new.data is not distinct from old.data
     and new.deleted is not distinct from old.deleted then
    return new;
  end if;

  if coalesce(d->>'closingId', '') <> '' then
    allowed := array['daily_closing','manage_expenses','approve_transactions'];
  elsif d->>'type' = 'paid_out' then
    allowed := array['manage_purchases','manage_expenses','approve_transactions'];
  else
    allowed := array['manage_expenses','approve_transactions'];
  end if;
  -- a closing entry being changed into something else is judged by both versions
  if tg_op = 'UPDATE' and coalesce(old.data->>'closingId','') <> coalesce(new.data->>'closingId','') then
    allowed := array['manage_expenses','approve_transactions'];
  end if;

  return case when public.my_any_perm(allowed) then coalesce(new, old) end;
end $$;
