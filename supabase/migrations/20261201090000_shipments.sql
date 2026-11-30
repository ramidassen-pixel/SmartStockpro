-- SmartStock Pro — Shipments (containers / imports) and their landed costs.
-- A shipment groups received deliveries (GRNs) with the costs of bringing them in: freight,
-- duty, clearing, transport. The app spreads those costs over the items, raising their cost price.
-- Same shape and access rules as the other biz_* tables.

create table if not exists public.biz_shipments (
  id          text not null,
  business_id text not null,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  primary key (id, business_id)
);
create index if not exists biz_shipments_business_id_idx on public.biz_shipments (business_id);

alter table public.biz_shipments enable row level security;
create policy own_biz_select on public.biz_shipments for select using (business_id = (select public.my_business_id()));
create policy own_biz_insert on public.biz_shipments for insert with check (business_id = (select public.my_business_id()));
create policy own_biz_update on public.biz_shipments for update using (business_id = (select public.my_business_id())) with check (business_id = (select public.my_business_id()));
create policy own_biz_delete on public.biz_shipments for delete using (business_id = (select public.my_business_id()));

revoke all on public.biz_shipments from anon;
grant select, insert, update, delete on public.biz_shipments to authenticated;

create trigger trg_biz_shipments_updated before update on public.biz_shipments
  for each row execute function public.touch_updated_at();

-- Live updates to other devices, like the other biz_* tables
alter publication supabase_realtime add table public.biz_shipments;
