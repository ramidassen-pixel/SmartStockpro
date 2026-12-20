-- Fix for day_lock: the after-closing mark must not count as a change.
--
-- guard_biz_sales (money_permissions) runs before the day lock and saw the
-- afterClosing / afterClosingAt keys as an edit when a device sent its copy of a
-- marked sale without them. A cashier collecting money on such a sale was then
-- refused (edit_sales needed). Now:
--   * those two keys count like the payment keys (amountPaid, balance, status…),
--   * only the server sets or clears the mark: on insert it is removed unless the
--     day is locked, and on update it always stays as it was.

create or replace function public._sale_payment_keys()
returns text[] language sql immutable set search_path = '' as $$
  select array['amountPaid','balance','status','updatedAt','_updatedAt','afterClosing','afterClosingAt'];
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
    new.data := new.data - 'afterClosing' - 'afterClosingAt';   -- only the server sets the mark
    new_day := public._record_day(kind, new.data);
    if kind = 'cash' and coalesce(new.data->>'closingId', '') = 'CL-' || coalesce(new_day, '') then return new; end if;
    if public.day_locked(new.business_id, new_day) then
      new.data := new.data || jsonb_build_object('afterClosing', true,
        'afterClosingAt', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- the after-closing mark is the server's: keep it as it was, whatever the device sends
    new.data := new.data - 'afterClosing' - 'afterClosingAt';
    if old.data ? 'afterClosing' then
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
