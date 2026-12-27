-- Deleting a business removes everything that belongs to it.
--
-- purge_expired_deletions() (job purge-deleted-accounts, 03:00 UTC) had a fixed list of tables
-- that newer ones never joined: closings, cash entries, shipments, shortages, phone scan
-- tickets, support tickets, app activity and the stored files stayed behind. A business with
-- sales in core could also stop the whole job, because the core tables refer to each other
-- and were left to the cascade.
--
-- Now:
--   * Every table in public with a business_id is emptied for that business, so a new table is
--     covered without changing this function. Put data that must outlive a business elsewhere.
--   * core is emptied in the order its foreign keys need.
--   * Stored files (receipts/<business>/..., backups/<business>/...) are put on a list,
--     purge_files, and the purge-files Edge Function removes them through the Storage API.
--     It is called after the job commits. Files that could not be removed stay on the list and
--     are tried again the next night.
--   * A deleted team member also loses their support tickets, app activity, read marks and
--     phone scan tickets: those are about the person. The business keeps its own records,
--     including receipt photos and its activity log.
-- Unchanged: who is deleted and when (30 days after the request), and their logins.
--
-- biz_audit_log: deletes for a business in pending_deletion are not logged, and
-- trg_audit_purge clears its log when the business row goes. The day lock and permission
-- guards only check signed-in app users, so they don't stop this job.
--
-- Needs, outside this file: the purge-files function deployed with JWT verification OFF
-- (it checks the secret made below). Test: supabase/tests/purge_deleted_accounts.sql
--
-- Undo: put back the old purge_expired_deletions() (end of this file);
--       drop function public.purge_files_claim(text); drop table public.purge_files;
--       delete from vault.secrets where name = 'purge_files_secret';

create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'purge_files_secret') then
    perform vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
      'purge_files_secret', 'Proves to the purge-files function that the database is calling');
  end if;
end $$;

-- Files of deleted businesses that still have to be removed from Storage
create table if not exists public.purge_files (
  bucket_id text not null,
  name      text not null,
  queued_at timestamptz not null default now(),
  primary key (bucket_id, name)
);
alter table public.purge_files enable row level security;   -- and no policies: no direct access
revoke all on public.purge_files from public, anon, authenticated;

-- For the purge-files function only. Drops the files that are gone from the list and returns
-- the next 100. Null when the secret is wrong. Never offers a file of a business that exists
-- (for example one put back from a backup).
create or replace function public.purge_files_claim(p_secret text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_secret is null or not exists (select 1 from vault.decrypted_secrets v
      where v.name = 'purge_files_secret' and v.decrypted_secret = p_secret) then
    return null;
  end if;
  delete from public.purge_files q
   where not exists (select 1 from storage.objects o where o.bucket_id = q.bucket_id and o.name = q.name);
  return (select coalesce(jsonb_agg(jsonb_build_object('bucket', f.bucket_id, 'name', f.name)), '[]'::jsonb) from (
    select q.bucket_id, q.name from public.purge_files q
     where not exists (select 1 from public.platform_businesses b where b.id = split_part(q.name, '/', 1))
     order by q.queued_at, q.bucket_id, q.name limit 100) f);
end $$;
revoke all on function public.purge_files_claim(text) from public, anon, authenticated;
grant execute on function public.purge_files_claim(text) to service_role;

create or replace function public.purge_expired_deletions()
returns void language plpgsql security definer set search_path = '' as $$
declare
  biz record;
  usr record;
  t   text;
begin
  -- 1) Whole businesses whose owner requested deletion > 30 days ago:
  --    remove every business record, all team members, and their logins.
  for biz in
    select id from public.platform_businesses
    where status = 'pending_deletion'
      and deletion_requested_at is not null
      and deletion_requested_at < now() - interval '30 days'
  loop
    insert into public.purge_files (bucket_id, name)
      select o.bucket_id, o.name from storage.objects o where split_part(o.name, '/', 1) = biz.id
      on conflict do nothing;

    -- The team's own tickets and activity, also those not filed under this business
    delete from public.support_tickets   where user_id in (select id from public.platform_users where business_id = biz.id);
    delete from public.platform_activity where user_id in (select id from public.platform_users where business_id = biz.id);

    -- Lines before what they point at
    foreach t in array array['sale_items','payments','stock_movements','sales','customers','products','invoice_counters'] loop
      execute format('delete from core.%I where business_id = $1', t) using biz.id;
    end loop;

    -- platform_users goes last, below; biz_audit_log goes with the business row (trg_audit_purge)
    for t in
      select c.relname from pg_catalog.pg_class c
        join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'business_id' and not a.attisdropped
       where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and not c.relispartition
         and c.relname not in ('platform_users', 'biz_audit_log')
       order by c.relname
    loop
      execute format('delete from public.%I where business_id = $1', t) using biz.id;
    end loop;

    -- Deleting the auth user frees the email for a brand-new signup
    delete from auth.users
      where id::text in (select id from public.platform_users where business_id = biz.id);
    delete from public.platform_users      where business_id = biz.id;
    delete from public.platform_businesses where id = biz.id;
  end loop;

  -- 2) Individual (team member) accounts pending > 30 days:
  --    remove only that person; the business and its records are untouched.
  for usr in
    select id from public.platform_users
    where status = 'pending_deletion'
      and deletion_requested_at is not null
      and deletion_requested_at < now() - interval '30 days'
  loop
    delete from public.support_tickets        where user_id = usr.id;
    delete from public.platform_activity      where user_id = usr.id;
    delete from public.biz_notification_reads where user_id = usr.id;
    delete from public.phone_scan_tickets     where created_by::text = usr.id;
    delete from auth.users            where id::text = usr.id;
    delete from public.platform_users where id = usr.id;
  end loop;

  -- 3) Files, including any left from earlier nights. pg_net sends this after the commit.
  if exists (select 1 from public.purge_files) then
    begin
      perform net.http_post(
        url := 'https://ovbtqkpvhivqnnxojjwu.supabase.co/functions/v1/purge-files',
        body := '{}'::jsonb,
        headers := jsonb_build_object('Content-Type', 'application/json', 'x-purge-secret',
          (select v.decrypted_secret from vault.decrypted_secrets v where v.name = 'purge_files_secret')),
        timeout_milliseconds := 5000);
    exception when others then
      raise warning 'purge-files was not called, trying again tomorrow: %', sqlerrm;   -- the deletions still count
    end;
  end if;
end $$;
revoke all on function public.purge_expired_deletions() from public, anon, authenticated;

-- The function before this migration, for undoing it (it was made in the dashboard, not in this folder):
--
-- CREATE OR REPLACE FUNCTION public.purge_expired_deletions()
--  RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
-- AS $function$
-- DECLARE
--   biz record;
--   usr record;
--   t   text;
--   biz_tables text[] := ARRAY[
--     'biz_allocations','biz_categories','biz_customers','biz_employees',
--     'biz_expenses','biz_grns','biz_invoice_counters','biz_monthly_statements',
--     'biz_notification_reads','biz_notifications','biz_payments','biz_payroll',
--     'biz_products','biz_purchase_orders','biz_quotations','biz_sales',
--     'biz_settings','biz_skipped_invoices','biz_stock_movements',
--     'biz_supplier_bills','biz_suppliers'
--   ];
-- BEGIN
--   FOR biz IN
--     SELECT id FROM public.platform_businesses
--     WHERE status = 'pending_deletion'
--       AND deletion_requested_at IS NOT NULL
--       AND deletion_requested_at < now() - interval '30 days'
--   LOOP
--     FOREACH t IN ARRAY biz_tables LOOP
--       EXECUTE format('DELETE FROM public.%I WHERE business_id = $1', t) USING biz.id;
--     END LOOP;
--     DELETE FROM auth.users
--       WHERE id::text IN (SELECT id FROM public.platform_users WHERE business_id = biz.id);
--     DELETE FROM public.platform_users      WHERE business_id = biz.id;
--     DELETE FROM public.platform_businesses WHERE id = biz.id;
--   END LOOP;
--   FOR usr IN
--     SELECT id FROM public.platform_users
--     WHERE status = 'pending_deletion'
--       AND deletion_requested_at IS NOT NULL
--       AND deletion_requested_at < now() - interval '30 days'
--   LOOP
--     DELETE FROM auth.users          WHERE id::text = usr.id;
--     DELETE FROM public.platform_users WHERE id = usr.id;
--   END LOOP;
-- END;
-- $function$;
