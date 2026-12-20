-- Staff permissions for sales, payments, customers, expenses, payroll and cash,
-- checked by the database itself (Phase 1 of the access-control plan).
--
-- Until now only products and stock were checked on the server
-- (20261215090000_product_permissions.sql). Everything below was checked only
-- inside the app, so a signed-in staff member could change it through the API.
--
-- Same rules as the product guards:
--   * A refused write is SKIPPED (the trigger returns NULL), never raised: the app
--     uploads in order and stops at the first error, so raising would jam a
--     device's whole sync queue.
--   * Only requests made as the 'authenticated' role are checked. record_sale and
--     the other SECURITY DEFINER functions, the dashboard and the service role are not.
--   * The app saves with an upsert (INSERT … ON CONFLICT DO UPDATE). If the row
--     already exists, the INSERT check lets it through and the UPDATE check decides.
--   * Deleting is a soft delete (deleted = true), so it arrives as an UPDATE.
--
-- Permission names are the ones in assets/js/rbac.js; public.my_perm resolves
-- the person's role and the owner's per-person choices.

-- Does this row already exist? (an upsert of an existing row)
create or replace function public._biz_row_exists(p_table regclass, p_id text, p_business text)
returns boolean language plpgsql stable set search_path = '' as $$
declare found boolean;
begin
  execute format('select exists (select 1 from %s where id = $1 and business_id = $2)', p_table)
    into found using p_id, p_business;
  return found;
end $$;

-- Any one of these permissions?
create or replace function public.my_any_perm(p_perms text[])
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from unnest(p_perms) k where public.my_perm(k));
$$;
revoke all on function public.my_any_perm(text[]) from public, anon;
grant execute on function public.my_any_perm(text[]) to authenticated;

-- Fields that only move when money is collected on an invoice
-- (balance payment, "mark as paid") or when bookkeeping timestamps change.
create or replace function public._sale_payment_keys() returns text[]
language sql immutable set search_path = '' as $$
  select array['amountPaid','balance','status','updatedAt','_updatedAt'];
$$;

-- ── Sales (invoices) ───────────────────────────────────────────────────────
create or replace function public.guard_biz_sales() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;

  if tg_op = 'DELETE' then
    return case when public.my_perm('delete_sales') then old end;
  end if;

  if tg_op = 'INSERT' then
    if public._biz_row_exists('public.biz_sales', new.id, new.business_id) then return new; end if;
    if public.my_perm('create_sales') then return new; end if;
    -- quotation staff may turn one of the business's real quotations into an invoice
    -- (modules/quotations/quotations.js saves the quotation's id as fromQuotation)
    if public.my_perm('create_quotations') and coalesce(new.data->>'fromQuotation', '') <> ''
       and public._biz_row_exists('public.biz_quotations', new.data->>'fromQuotation', new.business_id) then
      return new;
    end if;
    return null;
  end if;

  -- UPDATE
  if new.deleted and not old.deleted then
    return case when public.my_perm('delete_sales') then new end;
  end if;
  if old.deleted and not new.deleted then
    -- an old copy coming back from a device must not bring a deleted invoice back
    return case when public.my_perm('delete_sales') then new end;
  end if;
  if new.data is not distinct from old.data then return new; end if;

  -- Collecting money on an invoice
  if public._changed_keys(new.data, old.data) <@ public._sale_payment_keys() then
    return case when public.my_any_perm(array['create_sales','edit_sales','manage_customers','approve_transactions']) then new end;
  end if;

  -- Changing items, prices, totals, customer, discount …
  return case when public.my_perm('edit_sales') then new end;
end $$;

drop trigger if exists trg_0_guard_sales on public.biz_sales;
create trigger trg_0_guard_sales before insert or update or delete on public.biz_sales
  for each row execute function public.guard_biz_sales();

-- ── Payments (money received on invoices) ──────────────────────────────────
create or replace function public.guard_biz_payments() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;

  if tg_op = 'DELETE' then
    return case when public.my_any_perm(array['delete_sales','approve_transactions']) then old end;
  end if;

  if tg_op = 'INSERT' then
    if public._biz_row_exists('public.biz_payments', new.id, new.business_id) then return new; end if;
    return case when public.my_any_perm(array['create_sales','edit_sales','manage_customers','approve_transactions']) then new end;
  end if;

  -- UPDATE
  if new.data is not distinct from old.data and new.deleted is not distinct from old.deleted then return new; end if;
  if new.deleted is distinct from old.deleted then
    return case when public.my_any_perm(array['delete_sales','approve_transactions']) then new end;
  end if;
  -- the payment taken with a sale changes when that invoice is edited
  return case when public.my_any_perm(array['edit_sales','approve_transactions']) then new end;
end $$;

drop trigger if exists trg_0_guard_payments on public.biz_payments;
create trigger trg_0_guard_payments before insert or update or delete on public.biz_payments
  for each row execute function public.guard_biz_payments();

-- ── Customers ──────────────────────────────────────────────────────────────
create or replace function public.guard_biz_customers() returns trigger
language plpgsql set search_path = '' as $$
declare
  sale_keys constant text[] := array['totalSpent','purchases','phone','email','address','updatedAt','_updatedAt'];
  sellers   constant text[] := array['manage_customers','create_sales','edit_sales','create_quotations'];
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;

  if tg_op = 'DELETE' then
    return case when public.my_perm('manage_customers') then old end;
  end if;

  if tg_op = 'INSERT' then
    if public._biz_row_exists('public.biz_customers', new.id, new.business_id) then return new; end if;
    -- a new customer is created while making a sale or quotation
    return case when public.my_any_perm(sellers) then new end;
  end if;

  -- UPDATE
  if new.deleted is distinct from old.deleted then
    return case when public.my_perm('manage_customers') then new end;
  end if;
  if new.data is not distinct from old.data then return new; end if;
  -- totals and contact details kept up to date by sales and quotations
  if public._changed_keys(new.data, old.data) <@ sale_keys then
    return case when public.my_any_perm(sellers) then new end;
  end if;
  return case when public.my_perm('manage_customers') then new end;
end $$;

drop trigger if exists trg_0_guard_customers on public.biz_customers;
create trigger trg_0_guard_customers before insert or update or delete on public.biz_customers
  for each row execute function public.guard_biz_customers();

-- ── One permission list for every change (expenses, payroll …) ─────────────
-- TG_ARGV holds the permissions, any one of which allows the change.
create or replace function public.guard_biz_by_perm() returns trigger
language plpgsql set search_path = '' as $$
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;
  if tg_op = 'UPDATE' and new.data is not distinct from old.data
     and new.deleted is not distinct from old.deleted then
    return new;  -- the device sending it again: nothing changes
  end if;
  return case when public.my_any_perm(tg_argv::text[]) then coalesce(new, old) end;
end $$;

-- Expenses and expense allocations
drop trigger if exists trg_0_guard_expenses on public.biz_expenses;
create trigger trg_0_guard_expenses before insert or update or delete on public.biz_expenses
  for each row execute function public.guard_biz_by_perm('manage_expenses');

drop trigger if exists trg_0_guard_allocations on public.biz_allocations;
create trigger trg_0_guard_allocations before insert or update or delete on public.biz_allocations
  for each row execute function public.guard_biz_by_perm('manage_expenses');

-- Employees, salary payments and monthly salary statements
drop trigger if exists trg_0_guard_employees on public.biz_employees;
create trigger trg_0_guard_employees before insert or update or delete on public.biz_employees
  for each row execute function public.guard_biz_by_perm('manage_payroll');

drop trigger if exists trg_0_guard_payroll on public.biz_payroll;
create trigger trg_0_guard_payroll before insert or update or delete on public.biz_payroll
  for each row execute function public.guard_biz_by_perm('manage_payroll');

drop trigger if exists trg_0_guard_statements on public.biz_monthly_statements;
create trigger trg_0_guard_statements before insert or update or delete on public.biz_monthly_statements
  for each row execute function public.guard_biz_by_perm('manage_payroll');

-- ── Cash entries (Cash Accounts) ───────────────────────────────────────────
-- Who may move money depends on what the entry is:
--   * written by a daily closing (closingId): whoever closes the day, i.e. sales staff
--   * a payment out for a shipment (paid_out, no closing): buying staff
--   * opening balances, owner money, transfers, count adjustments: money staff only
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
    allowed := array['create_sales','edit_sales','manage_expenses','approve_transactions'];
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

drop trigger if exists trg_0_guard_cash_entries on public.biz_cash_entries;
create trigger trg_0_guard_cash_entries before insert or update or delete on public.biz_cash_entries
  for each row execute function public.guard_biz_cash_entries();
