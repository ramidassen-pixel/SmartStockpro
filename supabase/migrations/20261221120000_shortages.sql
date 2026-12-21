-- SmartStock Pro — Shortage list (customers waiting for goods that were out of stock).
-- When a product is added to a sale and there is not enough of it, the seller can put the
-- missing quantity on this list for the customer ("wait for supplier"). Each record:
--   data: { customerId, customerName, customerPhone, productId, productName, unit, qty,
--           price, status: 'waiting' | 'done' | 'cancelled', date, createdBy, doneAt, doneBy }
-- Same shape and access rules as the other biz_ tables: anyone in the business may read
-- and write; rows are never hard-deleted through the API (the app only marks deleted).

create table if not exists public.biz_shortages (
  id          text not null,
  business_id text not null,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  primary key (id, business_id)
);
create index if not exists biz_shortages_business_id_idx on public.biz_shortages (business_id);

alter table public.biz_shortages enable row level security;
create policy own_biz_select on public.biz_shortages for select to authenticated using (business_id = (select public.my_business_id()));
create policy own_biz_insert on public.biz_shortages for insert to authenticated with check (business_id = (select public.my_business_id()));
create policy own_biz_update on public.biz_shortages for update to authenticated using (business_id = (select public.my_business_id())) with check (business_id = (select public.my_business_id()));

revoke all on public.biz_shortages from anon;
grant select, insert, update on public.biz_shortages to authenticated;

create trigger trg_biz_shortages_updated before update on public.biz_shortages
  for each row execute function public.touch_updated_at();

alter publication supabase_realtime add table public.biz_shortages;
