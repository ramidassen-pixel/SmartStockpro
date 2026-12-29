-- record_sale: one sale paid with several methods (part cash, part Mobile Money ...).
--
-- The sale form can now send
--   payments  [{method, amount, account, pay_ref}, ...]   two or more
-- Each is saved as its own "Initial payment" ('PAY-<sale id>', 'PAY-<sale id>-2', ...),
-- so every payment counts under the method and account it was made with. The sale keeps
-- payParts [{method, amount}]; its `payment` is the first method. What is not paid is owed.
-- A device that has not updated yet does not send `payments`, and its sales are saved
-- exactly as before.
--
-- Like the earlier changes to record_sale, this edits the function's current text, so it
-- cannot undo fixes from other migrations.

-- The payments ready to save, or null when there are fewer than two
create or replace function public._pay_parts(p_payments jsonb, p_total numeric) returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  x jsonb; n int := 0; v_amt numeric; v_method text; v_sum numeric := 0; out_parts jsonb := '[]'::jsonb;
begin
  if p_payments is null or jsonb_typeof(p_payments) <> 'array' or jsonb_array_length(p_payments) < 2 then return null; end if;
  if jsonb_array_length(p_payments) > 10 then raise exception 'Too many payments on one sale.'; end if;
  for x in select e from jsonb_array_elements(p_payments) with ordinality t(e, o) order by o loop
    n := n + 1;
    v_amt := round(coalesce((x->>'amount')::numeric, 0), 2);
    v_method := left(btrim(coalesce(x->>'method', '')), 60);
    if v_amt <= 0 then raise exception 'Enter an amount for every payment.'; end if;
    if v_method = '' or lower(v_method) = 'credit' then raise exception 'Choose how each amount was paid.'; end if;
    v_sum := v_sum + v_amt;
    out_parts := out_parts || jsonb_build_array(jsonb_build_object('method', v_method, 'amount', v_amt, 'part', n) || public._pay_details(x));
  end loop;
  if v_sum > p_total + 0.005 then raise exception 'The payments add up to more than the total of the sale.'; end if;
  return out_parts;
end $$;
revoke all on function public._pay_parts(jsonb, numeric) from public, anon;

do $mig$
declare
  d text := pg_get_functiondef('public.record_sale(jsonb)'::regprocedure);
  step text[];
  steps constant text[][] := array[
    array[$a$v_pay jsonb := null;$a$,
          $b$v_pay jsonb := null; v_parts jsonb := null; v_pays jsonb := '[]'::jsonb;$b$],
    array[$a$  v_bal := round(v_total - v_paid, 2);$a$,
          $b$  v_parts := public._pay_parts(p_sale->'payments', v_total);
  if v_parts is not null then
    v_paid := (select sum((e->>'amount')::numeric) from jsonb_array_elements(v_parts) e);
    v_method := v_parts->0->>'method';
  end if;
  v_bal := round(v_total - v_paid, 2);$b$],
    array[$a$|| public._scan_meta(p_sale->'scan');$a$,
          $b$|| public._scan_meta(p_sale->'scan');
  if v_parts is not null then
    v_sale := v_sale || jsonb_build_object('payParts', (select jsonb_agg(jsonb_build_object('method', e->'method', 'amount', e->'amount') order by o)
                                                        from jsonb_array_elements(v_parts) with ordinality t(e, o)));
  end if;$b$],
    array[$a$  if v_paid > 0 then
    v_pay :=$a$,
          $b$  if v_parts is not null then
    select jsonb_agg(jsonb_build_object('id', 'PAY-' || v_id || case when o > 1 then '-' || o else '' end, 'saleId', v_id,
        'customerId', nullif(p_sale->>'customer_id', ''), 'note', 'Initial payment', 'invoiceRef', v_id, 'paidAt', v_now) || e order by o)
      into v_pays from jsonb_array_elements(v_parts) with ordinality t(e, o);
    v_pay := v_pays->0;
    insert into public.biz_payments (id, business_id, data, deleted)
      select e->>'id', v_biz, e, false from jsonb_array_elements(v_pays) e;
  elsif v_paid > 0 then
    v_pay :=$b$],
    array[$a$'payment', v_pay, 'products', v_prods$a$,
          $b$'payment', v_pay, 'payments', v_pays, 'products', v_prods$b$]
  ];
begin
  if position('_pay_parts(' in d) > 0 then
    return;  -- already there
  end if;
  foreach step slice 1 in array steps loop
    if (length(d) - length(replace(d, step[1], ''))) / length(step[1]) <> 1 then
      raise exception 'record_sale has changed: could not find "%"', step[1];
    end if;
    d := replace(d, step[1], step[2]);
  end loop;
  execute d;
end $mig$;
