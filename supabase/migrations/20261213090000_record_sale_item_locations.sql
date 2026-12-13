-- SmartStock Pro — record_sale: each product line can come from its own location.
--
-- The sale form now lets the cashier choose, for every product, whether it leaves from the
-- Store or a warehouse. items[i].location (and locationName) say where that line's stock is
-- taken from; a line without "location" uses the sale's p_sale->>'location' as before, so
-- older app versions keep working unchanged. Each saved invoice line records its location.

create or replace function public.record_sale(p_sale jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_biz   text := public.my_business_id();
  v_uid   text := auth.uid()::text;
  v_id    text := nullif(p_sale->>'id', '');
  v_no    text := nullif(trim(coalesce(p_sale->>'invoice_no', '')), '');
  v_items jsonb := coalesce(p_sale->'items', '[]'::jsonb);
  v_date  text := coalesce(nullif(p_sale->>'date', ''), to_char(current_date, 'YYYY-MM-DD'));
  v_now   text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  v_type  text := case when p_sale->>'discount_type' = 'amount' then 'amount' else 'percent' end;
  v_dval  numeric := greatest(coalesce((p_sale->>'discount_value')::numeric, 0), 0);
  v_method text := coalesce(nullif(p_sale->>'payment_method', ''), 'Cash');
  v_loc   text := nullif(p_sale->>'location', '');
  v_locname text := coalesce(nullif(p_sale->>'location_name', ''), 'Store');
  v_sub numeric := 0; v_disc numeric; v_total numeric; v_paid numeric; v_bal numeric; v_status text;
  it jsonb; i int := 0; v_q numeric; v_before numeric; v_after numeric;
  v_lq jsonb; v_avail numeric; v_upd jsonb; v_iloc text; v_ilocname text;
  v_prod record; v_lines jsonb := '[]'::jsonb; v_prods jsonb := '[]'::jsonb; v_mvs jsonb := '[]'::jsonb;
  v_sale jsonb; v_pay jsonb := null; v_existing jsonb; v_pid text; v_pj jsonb; v_pname text;
begin
  if v_uid is null or v_biz is null then raise exception 'Please sign in again.' using errcode = '42501'; end if;
  if not exists (select 1 from public.platform_users u where u.id = v_uid and u.status = 'active') then
    raise exception 'Your account is not active yet, so it can''t record sales.' using errcode = '42501';
  end if;
  if v_id is null then raise exception 'Missing sale id'; end if;
  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) = 0 then raise exception 'Add at least one product.'; end if;

  -- Same sale sent twice (e.g. the network dropped after saving): return what was saved, change nothing
  select data into v_existing from public.biz_sales where id = v_id and business_id = v_biz;
  if found then
    return jsonb_build_object('sale', v_existing || jsonb_build_object('id', v_id), 'payment', null, 'products', '[]'::jsonb, 'movements', '[]'::jsonb, 'repeat', true);
  end if;

  -- One sale at a time per business: invoice numbers and stock checks can't race
  perform pg_advisory_xact_lock(hashtext('record_sale:' || v_biz));

  if v_no is not null then
    if exists (select 1 from public.biz_sales s where s.business_id = v_biz and not s.deleted
               and (s.data->>'invoiceNo' = v_no or s.id = v_no)) then
      raise exception 'Invoice No. % is already used. Change it and save again.', v_no using errcode = 'P0002';
    end if;
  else
    v_no := core.next_invoice_no(v_biz);
  end if;

  -- Stock: lock each product, refuse if the chosen location hasn't enough, reduce it
  for it in select * from jsonb_array_elements(v_items) loop
    i := i + 1;
    v_q := coalesce((it->>'qty')::numeric, 0);
    if v_q <= 0 then raise exception 'Quantity must be more than 0 for %', coalesce(it->>'name', 'an item'); end if;
    v_sub := v_sub + round(v_q * coalesce((it->>'price')::numeric, 0), 2);
    v_pid := nullif(it->>'id', '');
    -- each line may name its own location; otherwise the sale's location
    v_iloc := case when it ? 'location' then nullif(it->>'location', '') else v_loc end;
    v_ilocname := case when it ? 'location' then coalesce(nullif(it->>'locationName', ''), 'Store') else v_locname end;
    if v_pid is not null then
      select id, data into v_prod from public.biz_products where id = v_pid and business_id = v_biz and not deleted for update;
      if found then
        v_before := coalesce((v_prod.data->>'qty')::numeric, 0);
        v_lq := case when jsonb_typeof(v_prod.data->'locQty') = 'object' then v_prod.data->'locQty' else '{}'::jsonb end;
        if v_iloc is null then
          -- the Store: total minus what is recorded in the other locations
          v_avail := v_before - coalesce((select sum(case when jsonb_typeof(e.value) = 'number' then (e.value)::text::numeric else 0 end)
                                          from jsonb_each(v_lq) e), 0);
        else
          v_avail := coalesce(case when jsonb_typeof(v_lq->v_iloc) = 'number' then (v_lq->>v_iloc)::numeric end, 0);
        end if;
        if v_avail < v_q then
          raise exception 'Not enough stock for % in %: only % there (you tried to sell %).',
            v_prod.data->>'name', v_ilocname, greatest(v_avail, 0), v_q using errcode = 'P0001';
        end if;
        v_after := v_before - v_q;
        v_pname := v_prod.data->>'name';
        v_upd := jsonb_build_object('qty', v_after, 'updatedAt', v_date);
        if v_iloc is not null then
          v_upd := v_upd || jsonb_build_object('locQty', v_lq || jsonb_build_object(v_iloc, v_avail - v_q));
        end if;
        update public.biz_products set data = data || v_upd, updated_at = now()
          where id = v_pid returning jsonb_build_object('id', id, 'data', data) into v_pj;
        v_prods := v_prods || jsonb_build_array(v_pj);
        v_mvs := v_mvs || jsonb_build_array(jsonb_build_object(
          'id', 'MV-' || v_id || '-' || i, 'productId', v_pid, 'productName', v_pname, 'type', 'sale',
          'qty', -v_q, 'qtyBefore', v_before, 'qtyAfter', v_after, 'refType', 'sale', 'refId', v_id,
          'location', v_iloc, 'locationName', v_ilocname, 'locBefore', v_avail, 'locAfter', v_avail - v_q,
          'customer', coalesce(nullif(p_sale->>'customer_name',''), 'Walk-in Customer'),
          'date', v_date, 'note', 'Invoice ' || v_no, 'createdBy', coalesce(p_sale->>'created_by_name', ''), 'createdAt', v_now));
      end if;
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object('id', v_pid, 'name', it->>'name',
      'price', coalesce((it->>'price')::numeric, 0), 'cost', coalesce((it->>'cost')::numeric, 0), 'qty', v_q,
      'location', v_iloc, 'locationName', v_ilocname));
  end loop;

  -- Money is worked out here, not trusted from the device
  v_disc := case when v_type = 'amount' then least(v_dval, v_sub) else round(v_sub * least(v_dval, 100) / 100, 2) end;
  v_total := v_sub - v_disc;
  v_paid := case when p_sale->>'amount_paid' is null or p_sale->>'amount_paid' = ''
                 then (case when v_method = 'Credit' then 0 else v_total end)
                 else least(greatest((p_sale->>'amount_paid')::numeric, 0), v_total) end;
  v_bal := round(v_total - v_paid, 2);
  v_status := case when v_bal <= 0.005 then 'Paid' when v_paid > 0 then 'Partial' else 'Credit' end;
  if v_status = 'Paid' then v_paid := v_total; v_bal := 0; end if;

  v_sale := jsonb_build_object(
    'id', v_id, 'invoiceNo', v_no, 'customer', coalesce(nullif(p_sale->>'customer_name',''), 'Walk-in Customer'),
    'customerId', nullif(p_sale->>'customer_id', ''), 'customerPhone', coalesce(p_sale->>'customer_phone', ''),
    'items', v_lines, 'subtotal', v_sub,
    'discount', case when v_sub > 0 then round(v_disc / v_sub * 100, 2) else 0 end,
    'discountType', v_type, 'discountValue', v_dval, 'discountAmount', v_disc,
    'total', v_total, 'amountPaid', v_paid, 'balance', v_bal, 'payment', v_method, 'status', v_status,
    'date', v_date, 'notes', coalesce(p_sale->>'notes', ''), 'createdBy', v_uid,
    'createdByName', coalesce(p_sale->>'created_by_name', 'Unknown'), 'createdAt', v_date, 'serverChecked', true,
    'location', v_loc, 'locationName', v_locname) || public._scan_meta(p_sale->'scan');
  insert into public.biz_sales (id, business_id, data, deleted) values (v_id, v_biz, v_sale, false);

  if v_paid > 0 then
    v_pay := jsonb_build_object('id', 'PAY-' || v_id, 'saleId', v_id, 'customerId', nullif(p_sale->>'customer_id', ''),
      'amount', v_paid, 'method', v_method, 'note', 'Initial payment', 'invoiceRef', v_id, 'paidAt', v_now);
    insert into public.biz_payments (id, business_id, data, deleted) values ('PAY-' || v_id, v_biz, v_pay, false);
  end if;

  insert into public.biz_stock_movements (id, business_id, data, deleted)
    select m->>'id', v_biz, m, false from jsonb_array_elements(v_mvs) m;

  return jsonb_build_object('sale', v_sale, 'payment', v_pay, 'products', v_prods, 'movements', v_mvs);
end $$;

revoke all on function public.record_sale(jsonb) from public, anon;
grant execute on function public.record_sale(jsonb) to authenticated;
