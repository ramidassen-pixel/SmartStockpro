-- record_sale: keep where a payment was received and its transaction number.
--
-- The sale form can now send, for Mobile Money and Bank Transfer:
--   account  id of the cash account that received the money (settings.cashAccounts)
--   pay_ref  the transaction number of the transfer
-- Both are optional and are saved on the sale's own payment ('PAY-<sale id>') as
-- `account` (already read by the cash ledger) and `payRef`. A device that has not
-- updated yet sends neither, and its payments are saved exactly as before.
--
-- Like 20261220100000_record_sale_permission.sql, the change is made to the
-- function's current text, so it cannot undo fixes from other migrations.

create or replace function public._pay_details(p_sale jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'account', nullif(left(btrim(coalesce(p_sale->>'account', '')), 60), ''),
    'payRef',  nullif(left(btrim(coalesce(p_sale->>'pay_ref', '')), 60), '')));
$$;
revoke all on function public._pay_details(jsonb) from public, anon;

do $mig$
declare
  d text := pg_get_functiondef('public.record_sale(jsonb)'::regprocedure);
  anchor constant text := $a$'note', 'Initial payment', 'invoiceRef', v_id, 'paidAt', v_now);$a$;
  changed constant text := $b$'note', 'Initial payment', 'invoiceRef', v_id, 'paidAt', v_now) || public._pay_details(p_sale);$b$;
begin
  if position('_pay_details(p_sale)' in d) > 0 then
    return;  -- already there
  end if;
  if position(anchor in d) = 0 then
    raise exception 'record_sale has changed: could not find where the sale''s payment is saved';
  end if;
  execute replace(d, anchor, changed);
end $mig$;
