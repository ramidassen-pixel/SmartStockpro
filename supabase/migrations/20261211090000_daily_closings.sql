-- SmartStock Pro — Saved daily closings (the cashier's end-of-day report).
-- One record per business per date: id = 'CL-YYYY-MM-DD', so a day cannot be saved twice.
-- data holds the cash count, opening float, rate, the figures as they were at closing,
-- the explanation for a short/over box, and who closed / approved / reopened it.
-- data->>'status': 'closed' (cashier closed the day) → 'approved' (manager checked it);
-- a manager can reopen a day ('open') to correct it.
--
-- Lock: once a day is closed, only someone who may approve (owner, admin, or anyone given
-- "Approve Transactions") can change it, approve it, reopen it or remove it.
-- A blocked change is quietly ignored instead of raising an error: the app sends its
-- changes in a queue and an error would stop everything queued after it from syncing.
-- The app applies the same rules on screen.

create table if not exists public.biz_closings (
  id          text not null,
  business_id text not null,
  data        jsonb not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  deleted     boolean not null default false,
  primary key (id, business_id)
);
create index if not exists biz_closings_business_id_idx on public.biz_closings (business_id);

alter table public.biz_closings enable row level security;
create policy own_biz_select on public.biz_closings for select to authenticated using (business_id = (select public.my_business_id()));
create policy own_biz_insert on public.biz_closings for insert to authenticated with check (business_id = (select public.my_business_id()));
create policy own_biz_update on public.biz_closings for update to authenticated using (business_id = (select public.my_business_id())) with check (business_id = (select public.my_business_id()));
-- No delete policy: closings are never hard-deleted through the API (the app only marks deleted).

revoke all on public.biz_closings from anon;
grant select, insert, update on public.biz_closings to authenticated;

-- Can the signed-in user approve? Same rule as Perms.can('approve_transactions') in assets/js/rbac.js.
create or replace function public.my_can_approve()
returns boolean
language sql
stable security definer
set search_path = public
as $$
  select coalesce((
    select case
      when u.role = 'primary_admin' then true
      when u.permissions ? 'approve_transactions' then coalesce((u.permissions->>'approve_transactions')::boolean, false)
      else u.role = 'admin'
    end
    from platform_users u where u.id = (auth.uid())::text limit 1
  ), false);
$$;
revoke execute on function public.my_can_approve() from public, anon;
grant execute on function public.my_can_approve() to authenticated;

create or replace function public.guard_biz_closing_write()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if public.my_can_approve() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- Only an approver can save a day as approved.
    if new.data->>'status' = 'approved' then
      new.data := jsonb_set(new.data, '{status}', '"closed"');
    end if;
    return new;
  end if;

  -- UPDATE by someone who cannot approve
  if coalesce(old.data->>'status', '') in ('closed', 'approved') then
    return old;   -- locked: keep the row exactly as it was
  end if;
  if new.data->>'status' = 'approved' then
    return old;
  end if;
  return new;
end;
$$;

create trigger trg_biz_closings_guard before insert or update on public.biz_closings
  for each row execute function public.guard_biz_closing_write();
create trigger trg_biz_closings_updated before update on public.biz_closings
  for each row execute function public.touch_updated_at();

-- Live updates to other devices, like the other biz_* tables
alter publication supabase_realtime add table public.biz_closings;
