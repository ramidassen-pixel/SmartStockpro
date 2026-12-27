-- Checks that purge_expired_deletions() removes everything of a deleted business and nothing else.
--
-- Run it in the Supabase SQL editor after the migration 20261227150000_purge_everything.sql.
-- It makes three pretend businesses, runs the real job, and ALWAYS ends with an error, so the
-- database undoes all of it. The message says "PURGE TEST PASSED" or what went wrong.
-- It stops before doing anything if a real account is waiting to be deleted.
do $test$
declare
  gone  constant text := 'ZZTEST-PURGE-GONE';    -- deleted 31 days ago
  kept  constant text := 'ZZTEST-PURGE-KEPT';    -- active, one member left 31 days ago
  soon  constant text := 'ZZTEST-PURGE-SOON';    -- deleted 10 days ago: can still be restored
  biz   text;
  own   uuid;
  mem   uuid;
  kept_mem uuid;
  gone_mem uuid;
  t     record;
  n     bigint;
  day   constant text := to_char(current_date - 40, 'YYYY-MM-DD');
  counts jsonb := '{}';
  want  bigint;
  bad   text[] := '{}';
  files jsonb;
  key   text;
  calls bigint;
begin
  if exists (select 1 from public.platform_businesses where status = 'pending_deletion')
     or exists (select 1 from public.platform_users where status = 'pending_deletion') then
    raise exception 'PURGE TEST NOT RUN: a real account is waiting to be deleted';
  end if;

  -- ── Three pretend businesses with a row in every table ──
  foreach biz in array array[gone, kept, soon] loop
    own := gen_random_uuid(); mem := gen_random_uuid();
    insert into public.platform_businesses (id, name) values (biz, 'Purge test');
    insert into auth.users (id, email) values (own, own || '@example.test'), (mem, mem || '@example.test');
    insert into public.platform_users (id, business_id, name, role, status) values
      (own::text, biz, 'Test Owner', 'primary_admin', 'active'), (mem::text, biz, 'Test Member', 'sales_employee', 'active');
    if biz = kept then kept_mem := mem; elsif biz = gone then gone_mem := mem; end if;

    for t in select unnest(array['biz_allocations','biz_customers','biz_employees','biz_expenses','biz_grns',
        'biz_monthly_statements','biz_payments','biz_payroll','biz_products','biz_purchase_orders','biz_quotations',
        'biz_sales','biz_shipments','biz_shortages','biz_stock_movements','biz_supplier_bills','biz_suppliers',
        'biz_cash_entries','biz_closings','biz_notifications']) as name loop
      execute format('insert into public.%I (id, business_id, data) values ($1, $2, $3)', t.name)
        using 'zz-' || t.name || biz, biz, jsonb_build_object('date', day, 'name', 'Test', 'amount', 5);
    end loop;
    -- the day of those records is closed, so the day lock is on
    update public.biz_closings set data = data || '{"status":"approved"}' where business_id = biz;
    insert into public.biz_categories (business_id) values (biz);
    insert into public.biz_settings (business_id, data) values (biz, '{}');
    insert into public.biz_invoice_counters (business_id) values (biz);
    insert into public.biz_skipped_invoices (business_id, invoice_number) values (biz, 'ZZ-1');
    insert into public.biz_insights (business_id, day, kind, severity, title) values (biz, current_date, 'zz', 'info', 'Test');
    insert into public.business_plans (business_id, plan) values (biz, 'shop');
    insert into public.plan_payments (business_id, plan, months, amount, network, payer_phone, txn_id)
      values (biz, 'shop', 1, 5, 'MTN MoMo', '0770000000', 'ZZ' || right(biz, 4));
    insert into public.biz_notification_reads (notification_id, business_id, user_id) values ('zz1', biz, own::text), ('zz1', biz, mem::text);
    insert into public.platform_activity (business_id, user_id, event) values (biz, own::text, 'zz'), (biz, mem::text, 'zz');
    insert into public.phone_scan_tickets (code, business_id, path, token, created_by)
      select c, biz, biz || '/PH-' || c || '.jpg', 'zz', u
        from (values (replace(own::text, '-', ''), own), (replace(mem::text, '-', ''), mem)) v(c, u);
    insert into public.support_tickets (id, ticket_number, business_id, user_id, subject, message)
      values ('zzo' || biz, 'zzo' || biz, biz, own::text, 's', 'm'), ('zzm' || biz, 'zzm' || biz, biz, mem::text, 's', 'm');
    insert into public.support_messages (ticket_id, sender_type, message) values ('zzo' || biz, 'user', 'm'), ('zzm' || biz, 'user', 'm');
    -- the core copy: a sale line that points at a product, a payment and a stock movement
    insert into core.customers (id, business_id, name) values ('zzc' || biz, biz, 'c');
    insert into core.products (id, business_id, name) values ('zzp' || biz, biz, 'p');
    insert into core.sales (id, business_id, invoice_no, sale_date, subtotal, total, balance, status, customer_id)
      values ('zzs' || biz, biz, 'ZZ-9', current_date, 5, 5, 5, 'Credit', 'zzc' || biz);
    insert into core.sale_items (sale_id, business_id, line_no, product_id, product_name, qty, unit_price)
      values ('zzs' || biz, biz, 1, 'zzp' || biz, 'p', 1, 5);
    insert into core.payments (id, business_id, sale_id, amount) values ('zzy' || biz, biz, 'zzs' || biz, 5);
    insert into core.stock_movements (id, business_id, product_id, type, qty) values ('zzm' || biz, biz, 'zzp' || biz, 'sale', 1);
    insert into core.invoice_counters (business_id) values (biz);
    insert into storage.objects (bucket_id, name) values ('receipts', biz || '/a.jpg'), ('backups', biz || '/b/c.json');
  end loop;
  -- a request a member sent before joining the business
  insert into public.support_tickets (id, ticket_number, business_id, user_id, subject, message)
    values ('zznobiz', 'zznobiz', null, gone_mem::text, 's', 'm');

  update public.platform_businesses set status = 'pending_deletion', deletion_requested_at = now() - interval '31 days' where id = gone;
  update public.platform_businesses set status = 'pending_deletion', deletion_requested_at = now() - interval '10 days' where id = soon;
  update public.platform_users set status = 'pending_deletion', deletion_requested_at = now() - interval '31 days' where id = kept_mem::text;

  -- ── Every table with a business_id must hold a test row, so a new table can't be forgotten ──
  for t in select c.oid::regclass::text as name, b.id as biz
             from pg_class c join pg_namespace s on s.oid = c.relnamespace
             join pg_attribute a on a.attrelid = c.oid and a.attname = 'business_id' and not a.attisdropped
             cross join unnest(array[gone, kept, soon]) b(id)
            where c.relkind in ('r', 'p') and s.nspname in ('public', 'core') loop
    execute format('select count(*) from %s where business_id = $1', t.name) into n using t.biz;
    if n = 0 then bad := bad || ('no test row in ' || t.name); end if;
    counts := counts || jsonb_build_object(t.name || '|' || t.biz, n);
  end loop;
  if bad <> '{}' then raise exception 'PURGE TEST FAILED: %', bad; end if;
  select count(*) into calls from net.http_request_queue where url like '%/purge-files';

  perform public.purge_expired_deletions();

  -- ── What is left ──
  for t in select split_part(key_, '|', 1) as name, split_part(key_, '|', 2) as biz, value::bigint as before
             from jsonb_each_text(counts) e(key_, value) loop
    execute format('select count(*) from %s where business_id = $1', t.name) into n using t.biz;
    want := case when t.biz = gone then 0
                 when t.biz = kept and t.name like '%biz_audit_log' then t.before + 1     -- "removed team member"
                 when t.biz = kept and t.name ~ '(platform_users|support_tickets|platform_activity|biz_notification_reads|phone_scan_tickets)$' then t.before - 1
                 else t.before end;
    if n <> want then bad := bad || format('%s of %s: %s rows, expected %s', t.name, t.biz, n, want); end if;
  end loop;
  if exists (select 1 from public.platform_businesses where id = gone) then bad := bad || 'business still there'::text; end if;
  if (select count(*) from public.platform_businesses where id in (kept, soon)) <> 2 then bad := bad || 'another business was deleted'::text; end if;
  if exists (select 1 from auth.users where id in (gone_mem, kept_mem)) then bad := bad || 'a login is still there'::text; end if;
  if exists (select 1 from public.support_tickets where id in ('zznobiz', 'zzm' || kept)) then bad := bad || 'a support ticket of a deleted person is still there'::text; end if;
  if exists (select 1 from public.support_messages where ticket_id in ('zzo' || gone, 'zzm' || gone, 'zzm' || kept)) then bad := bad || 'support messages are still there'::text; end if;
  if (select count(*) from public.support_messages where ticket_id in ('zzo' || kept, 'zzo' || soon, 'zzm' || soon)) <> 3 then bad := bad || 'support messages of others were deleted'::text; end if;

  -- ── Files: exactly the deleted business's, and only for a caller with the secret ──
  if (select count(*) from net.http_request_queue where url like '%/purge-files') <> calls + 1 then bad := bad || 'purge-files was not called once'::text; end if;
  if public.purge_files_claim('wrong') is not null or public.purge_files_claim(null) is not null then bad := bad || 'claim without the secret'::text; end if;
  select decrypted_secret into key from vault.decrypted_secrets where name = 'purge_files_secret';
  select jsonb_agg(f->>'name' order by f->>'name') into files from jsonb_array_elements(public.purge_files_claim(key)) f where f->>'name' like 'ZZTEST%';
  if files is distinct from jsonb_build_array(gone || '/a.jpg', gone || '/b/c.json') then bad := bad || ('files: ' || coalesce(files::text, 'none')); end if;
  insert into public.purge_files (bucket_id, name) values ('receipts', kept || '/a.jpg');
  if public.purge_files_claim(key)::text like '%' || kept || '%' then bad := bad || 'offers a file of a business that exists'::text; end if;
  perform set_config('storage.allow_delete_query', 'true', true);     -- pretend the Storage API removed them
  delete from storage.objects where name like gone || '/%';
  perform public.purge_files_claim(key);
  if exists (select 1 from public.purge_files where name like gone || '/%') then bad := bad || 'removed files stay on the list'::text; end if;
  if has_function_privilege('authenticated', 'public.purge_files_claim(text)', 'execute')
     or has_function_privilege('anon', 'public.purge_files_claim(text)', 'execute')
     or has_function_privilege('authenticated', 'public.purge_expired_deletions()', 'execute')
     or has_table_privilege('authenticated', 'public.purge_files', 'select, insert, update, delete')
     or has_table_privilege('anon', 'public.purge_files', 'select, insert, update, delete') then bad := bad || 'app users have access'::text; end if;

  if bad <> '{}' then raise exception 'PURGE TEST FAILED: %', bad; end if;
  raise exception 'PURGE TEST PASSED: % table checks. Everything was undone.', (select count(*) from jsonb_object_keys(counts));
end $test$;
