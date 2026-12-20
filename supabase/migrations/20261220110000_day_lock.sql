-- Lock a day once it is saved in Daily Closing (Phase 1 of the access-control plan).
--
-- A day is locked while its closing (biz_closings, id 'CL-YYYY-MM-DD') is 'closed'
-- (waiting for approval) or 'approved'. A manager reopens it from Daily Closing,
-- with a reason that is kept in the closing's history, to make corrections.
--
-- While a day is locked:
--   * Existing sales, payments, expenses, salary payments and cash entries of that
--     day cannot be changed or deleted, by anyone (owner included). The one change
--     allowed is collecting money on an invoice of that day (amountPaid, balance,
--     status): that payment happens today and is recorded today.
--     A refused change is SKIPPED (the trigger returns NULL), never raised, so a
--     device's upload queue cannot jam (see the notes in money_permissions).
--   * A NEW record for that day is kept, but marked data.afterClosing = true. A phone
--     that was offline cannot know the day was closed, and refusing would lose a real
--     sale or payment. Daily Closing lists these records for the manager.
--     This also applies to sales recorded through record_sale.
--
-- The date each record belongs to is the one Daily Closing and the cash ledger use:
--   sales: date · payments: paidAt (or date) · expenses: date ·
--   payroll: date (or paidAt) · cash entries: date
-- The cash entries a closing writes itself (closingId = that closing) are not locked
-- by their own closing.
-- The app applies the same rules on screen (DB.dayLocked / DB.needOpenDay).

create or replace function public.day_locked(p_business text, p_date text)
returns boolean language sql stable security definer set search_path = '' as $$
  select p_date is not null and length(p_date) >= 10 and exists (
    select 1 from public.biz_closings c
     where c.business_id = p_business and c.id = 'CL-' || left(p_date, 10)
       and not c.deleted and c.data->>'status' in ('closed', 'approved'));
$$;
revoke all on function public.day_locked(text, text) from public, anon;
grant execute on function public.day_locked(text, text) to authenticated;

-- The day a record belongs to (TG_ARGV[0] says which kind of record)
create or replace function public._record_day(p_kind text, d jsonb)
returns text language sql immutable set search_path = '' as $$
  select left(nullif(case p_kind
    when 'payment' then coalesce(nullif(d->>'paidAt', ''), d->>'date')
    when 'payroll' then coalesce(nullif(d->>'date', ''), d->>'paidAt')
    else d->>'date' end, ''), 10);
$$;

create or replace function public.guard_biz_day_lock() returns trigger
language plpgsql set search_path = '' as $$
declare
  kind     constant text := tg_argv[0];
  new_day  text;
  old_day  text;
  locked   boolean;
begin
  if tg_op = 'INSERT' then
    -- an upsert of a row that already exists: the UPDATE check decides
    if public._biz_row_exists(tg_relid::regclass, new.id, new.business_id) then return new; end if;
    new_day := public._record_day(kind, new.data);
    if kind = 'cash' and coalesce(new.data->>'closingId', '') = 'CL-' || coalesce(new_day, '') then return new; end if;
    if public.day_locked(new.business_id, new_day) then
      new.data := new.data || jsonb_build_object('afterClosing', true,
        'afterClosingAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- keep the after-closing mark when a device sends its own (unmarked) copy again
    if old.data ? 'afterClosing' and not (new.data ? 'afterClosing') then
      new.data := new.data || jsonb_build_object('afterClosing', old.data->'afterClosing',
                                                 'afterClosingAt', old.data->'afterClosingAt');
    end if;
  end if;

  -- Changes and deletes: only API requests are checked (server functions, the
  -- dashboard and the service role can still correct records)
  if current_user <> 'authenticated' then return coalesce(new, old); end if;

  old_day := public._record_day(kind, old.data);
  if tg_op = 'UPDATE' then new_day := public._record_day(kind, new.data); end if;
  if kind = 'cash' and coalesce(old.data->>'closingId', '') = 'CL-' || coalesce(old_day, '') then
    return coalesce(new, old);   -- the closing's own entries follow the closing
  end if;

  locked := public.day_locked(old.business_id, old_day)
         or (tg_op = 'UPDATE' and new_day is distinct from old_day and public.day_locked(old.business_id, new_day));
  if not locked then return coalesce(new, old); end if;

  if tg_op = 'DELETE' then return null; end if;
  if new.data is not distinct from old.data and new.deleted is not distinct from old.deleted then return new; end if;
  -- collecting money on an invoice of a closed day
  if kind = 'sale' and new.deleted is not distinct from old.deleted
     and public._changed_keys(new.data, old.data) <@ public._sale_payment_keys() then
    return new;
  end if;
  return null;
end $$;

-- trg_1_*: runs after the permission checks (trg_0_*) and before the others
drop trigger if exists trg_1_day_lock on public.biz_sales;
create trigger trg_1_day_lock before insert or update or delete on public.biz_sales
  for each row execute function public.guard_biz_day_lock('sale');
drop trigger if exists trg_1_day_lock on public.biz_payments;
create trigger trg_1_day_lock before insert or update or delete on public.biz_payments
  for each row execute function public.guard_biz_day_lock('payment');
drop trigger if exists trg_1_day_lock on public.biz_expenses;
create trigger trg_1_day_lock before insert or update or delete on public.biz_expenses
  for each row execute function public.guard_biz_day_lock('expense');
drop trigger if exists trg_1_day_lock on public.biz_payroll;
create trigger trg_1_day_lock before insert or update or delete on public.biz_payroll
  for each row execute function public.guard_biz_day_lock('payroll');
drop trigger if exists trg_1_day_lock on public.biz_cash_entries;
create trigger trg_1_day_lock before insert or update or delete on public.biz_cash_entries
  for each row execute function public.guard_biz_day_lock('cash');
