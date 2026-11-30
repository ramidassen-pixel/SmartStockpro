-- SmartStock Pro — Cash accounts (Cash drawer, Mobile Money, Bank …).
-- Account balances are worked out in the app from sales, payments, expenses, payroll and
-- supplier-bill payments. This table holds the money movements that have no other home:
-- opening balances, transfers between accounts (e.g. a bank deposit), money the owner puts
-- in or takes out, and count adjustments. Same shape and access rules as the other biz_* tables.

create table if not exists public.biz_cash_entries (
  id          text not null,
  business_id text not null,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  primary key (id, business_id)
);
create index if not exists biz_cash_entries_business_id_idx on public.biz_cash_entries (business_id);

alter table public.biz_cash_entries enable row level security;
create policy own_biz_select on public.biz_cash_entries for select using (business_id = (select public.my_business_id()));
create policy own_biz_insert on public.biz_cash_entries for insert with check (business_id = (select public.my_business_id()));
create policy own_biz_update on public.biz_cash_entries for update using (business_id = (select public.my_business_id())) with check (business_id = (select public.my_business_id()));
create policy own_biz_delete on public.biz_cash_entries for delete using (business_id = (select public.my_business_id()));

revoke all on public.biz_cash_entries from anon;
grant select, insert, update, delete on public.biz_cash_entries to authenticated;

create trigger trg_biz_cash_entries_updated before update on public.biz_cash_entries
  for each row execute function public.touch_updated_at();

-- Live updates to other devices, like the other biz_* tables
alter publication supabase_realtime add table public.biz_cash_entries;
