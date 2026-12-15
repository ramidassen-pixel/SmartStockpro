-- Staff permissions for products and stock, checked by the database itself.
--
-- Until now the role permissions (Create / Edit / Delete Products, Manage Inventory …)
-- were only checked by the app, so anyone signed in to the business could change
-- products through the API. These triggers check them on the server.
--
-- How a refused write behaves: it is SKIPPED (the trigger returns NULL), not raised.
-- The app uploads its changes in order and stops at the first error, so raising
-- would jam a device's whole sync queue (see sync-queue notes).
--
-- Who is checked: only requests made as the 'authenticated' role (the app, the REST
-- API). Server functions that run as their owner (record_sale and the other
-- SECURITY DEFINER functions), the dashboard and the service role are not.
--
-- Keep public.my_perm's role lists in step with ROLE_PRESETS in assets/js/rbac.js.

-- ── Does the signed-in user have this permission? ──────────────────────────
create or replace function public.my_perm(p_perm text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
declare
  u record;
begin
  select role, status, permissions into u
    from public.platform_users where id = (auth.uid())::text limit 1;
  if not found then return false; end if;
  if u.role = 'primary_admin' then return true; end if;
  -- staff not yet approved, or switched off, may do nothing
  if coalesce(u.status, '') not in ('active', 'pending_deletion') then return false; end if;
  -- permissions set for this person override their role (same as Perms.can)
  if u.permissions is not null and jsonb_typeof(u.permissions) = 'object' and u.permissions ? p_perm then
    return coalesce(u.permissions->>p_perm, '') not in ('', 'false', '0', 'null');
  end if;
  return p_perm = any (case u.role
    when 'admin' then array[
      'create_sales','edit_sales','delete_sales',
      'create_products','edit_products','delete_products',
      'manage_inventory','manage_customers','manage_suppliers',
      'manage_payroll','manage_users',
      'view_reports','export_reports','view_financial',
      'manage_expenses','approve_transactions',
      'create_quotations','manage_purchases',
      'access_settings','access_ai',
      'manage_branches','view_audit_logs']
    when 'accountant' then array[
      'view_reports','export_reports','view_financial',
      'manage_expenses','manage_payroll','create_quotations','access_ai']
    when 'store_manager' then array[
      'create_products','edit_products','manage_inventory',
      'manage_suppliers','manage_purchases','view_reports','create_quotations']
    when 'sales_employee' then array['create_sales','create_quotations','manage_customers']
    when 'viewer' then array['view_reports','view_financial','view_audit_logs']
    else array[]::text[] end);
end $$;
revoke all on function public.my_perm(text) from public, anon;
grant execute on function public.my_perm(text) to authenticated;

-- Keys of a product's data that changed between two versions
create or replace function public._changed_keys(a jsonb, b jsonb) returns text[]
language sql immutable set search_path = '' as $$
  select coalesce(array_agg(coalesce(n.key, o.key)), '{}')
    from jsonb_each(coalesce(a, '{}'::jsonb)) n
    full join jsonb_each(coalesce(b, '{}'::jsonb)) o on o.key = n.key
   where n.value is distinct from o.value;
$$;

-- ── Products ───────────────────────────────────────────────────────────────
create or replace function public.guard_biz_products() returns trigger
language plpgsql set search_path = '' as $$
declare
  changed text[];
  stock_keys constant text[] := array['qty','locQty','updatedAt','_updatedAt'];
  cost_keys  constant text[] := array['cost','defaultSupplierId','reorderQty'];
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;

  if tg_op = 'DELETE' then
    return case when public.my_perm('delete_products') then old end;
  end if;

  if tg_op = 'INSERT' then
    -- The app saves with an upsert; if the product already exists, the
    -- update check below decides instead.
    if exists (select 1 from public.biz_products where id = new.id and business_id = new.business_id) then return new; end if;
    return case when public.my_perm('create_products') then new end;
  end if;

  -- UPDATE
  if new.deleted and not old.deleted then
    return case when public.my_perm('delete_products') then new end;
  end if;
  if old.deleted and not new.deleted then
    return case when public.my_perm('create_products') or public.my_perm('edit_products') then new end;
  end if;

  changed := public._changed_keys(new.data, old.data);

  -- Only the quantity: stock work, and sales made or edited on the device
  if changed <@ stock_keys then
    return case when public.my_perm('manage_inventory') or public.my_perm('manage_purchases')
                  or public.my_perm('edit_products')
                  or public.my_perm('create_sales') or public.my_perm('edit_sales') then new end;
  end if;

  -- Quantity and cost price: receiving stock (average cost), landed-cost allocation
  if changed <@ (stock_keys || cost_keys) then
    return case when public.my_perm('manage_inventory') or public.my_perm('manage_purchases')
                  or public.my_perm('edit_products') or public.my_perm('manage_expenses') then new end;
  end if;

  -- Name, selling price, category, unit, … : editing the product
  return case when public.my_perm('edit_products') then new end;
end $$;

drop trigger if exists trg_0_guard_products on public.biz_products;
create trigger trg_0_guard_products before insert or update or delete on public.biz_products
  for each row execute function public.guard_biz_products();

-- ── Product categories ─────────────────────────────────────────────────────
create or replace function public.guard_biz_categories() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;
  if tg_op = 'INSERT' and exists (select 1 from public.biz_categories where business_id = new.business_id) then
    return new;  -- upsert of the existing row: the update check decides
  end if;
  if tg_op = 'UPDATE' and new.categories is not distinct from old.categories then return new; end if;
  return case when public.my_perm('edit_products') or public.my_perm('create_products') then coalesce(new, old) end;
end $$;

drop trigger if exists trg_0_guard_categories on public.biz_categories;
create trigger trg_0_guard_categories before insert or update or delete on public.biz_categories
  for each row execute function public.guard_biz_categories();

-- ── Stock movements (the stock history) ────────────────────────────────────
-- Anyone who can change stock may add to the history; only the owner and
-- admins may change or remove what is already there.
create or replace function public.guard_biz_stock_movements() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;

  if tg_op = 'INSERT' then
    if exists (select 1 from public.biz_stock_movements where id = new.id and business_id = new.business_id) then return new; end if;
    return case when public.my_perm('manage_inventory') or public.my_perm('manage_purchases')
                  or public.my_perm('create_products') or public.my_perm('edit_products')
                  or public.my_perm('create_sales') or public.my_perm('edit_sales') then new end;
  end if;

  if tg_op = 'UPDATE' and new.data is not distinct from old.data and new.deleted is not distinct from old.deleted then
    return null;  -- the device sending it again: nothing to change
  end if;
  return case when public.my_perm('approve_transactions') then coalesce(new, old) end;
end $$;

drop trigger if exists trg_0_guard_movements on public.biz_stock_movements;
create trigger trg_0_guard_movements before insert or update or delete on public.biz_stock_movements
  for each row execute function public.guard_biz_stock_movements();

-- ── Goods received (GRNs) ──────────────────────────────────────────────────
create or replace function public.guard_biz_grns() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;
  if tg_op = 'INSERT' then
    if exists (select 1 from public.biz_grns where id = new.id and business_id = new.business_id) then return new; end if;
    return case when public.my_perm('manage_inventory') or public.my_perm('manage_purchases') then new end;
  end if;
  -- changing one: also recording its bill against it
  return case when public.my_perm('manage_inventory') or public.my_perm('manage_purchases')
                or public.my_perm('manage_suppliers') or public.my_perm('manage_expenses') then coalesce(new, old) end;
end $$;

drop trigger if exists trg_0_guard_grns on public.biz_grns;
create trigger trg_0_guard_grns before insert or update or delete on public.biz_grns
  for each row execute function public.guard_biz_grns();
