-- Price history: products now carry priceLog (every selling/cost price change).
-- When stock is received the app saves the new average cost together with a
-- priceLog entry, so the guard must treat priceLog like the cost fields.
-- Otherwise staff who may receive stock but not edit products would have
-- those cost updates skipped. Selling-price changes still need Edit Products.
create or replace function public.guard_biz_products() returns trigger
language plpgsql set search_path = '' as $$
declare
  changed text[];
  stock_keys constant text[] := array['qty','locQty','updatedAt','_updatedAt'];
  cost_keys  constant text[] := array['cost','defaultSupplierId','reorderQty','priceLog'];
begin
  if current_user <> 'authenticated' then return coalesce(new, old); end if;

  if tg_op = 'DELETE' then
    return case when public.my_perm('delete_products') then old end;
  end if;

  if tg_op = 'INSERT' then
    if exists (select 1 from public.biz_products where id = new.id and business_id = new.business_id) then return new; end if;
    return case when public.my_perm('create_products') then new end;
  end if;

  if new.deleted and not old.deleted then
    return case when public.my_perm('delete_products') then new end;
  end if;
  if old.deleted and not new.deleted then
    return case when public.my_perm('create_products') or public.my_perm('edit_products') then new end;
  end if;

  changed := public._changed_keys(new.data, old.data);

  if changed <@ stock_keys then
    return case when public.my_perm('manage_inventory') or public.my_perm('manage_purchases')
                  or public.my_perm('edit_products')
                  or public.my_perm('create_sales') or public.my_perm('edit_sales') then new end;
  end if;

  if changed <@ (stock_keys || cost_keys) then
    return case when public.my_perm('manage_inventory') or public.my_perm('manage_purchases')
                  or public.my_perm('edit_products') or public.my_perm('manage_expenses') then new end;
  end if;

  return case when public.my_perm('edit_products') then new end;
end $$;
