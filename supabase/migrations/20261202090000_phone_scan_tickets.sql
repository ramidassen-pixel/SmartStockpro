-- SmartStock Pro — Receipt photos from a phone without signing in.
-- The computer (signed in) asks Storage for a one-time upload link to
-- receipts/<business>/PH-<code>.jpg and stores it here under a short random code.
-- The QR code carries only that code. The phone's camera page (scan.html, no sign-in)
-- trades the code for the upload link with phone_scan_ticket() and sends one photo.
-- A ticket lasts 15 minutes; the upload link allows a single file at that exact path.

create table if not exists public.phone_scan_tickets (
  code        text primary key check (code ~ '^[a-z0-9]{12,40}$'),
  business_id text not null,
  path        text not null,
  token       text not null,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default now() + interval '15 minutes',
  check (path = business_id || '/PH-' || code || '.jpg')
);

alter table public.phone_scan_tickets enable row level security;
-- Signed-in staff can create tickets for their own business only. Nobody reads the table directly.
create policy own_biz_insert on public.phone_scan_tickets for insert to authenticated
  with check (business_id = (select public.my_business_id()) and expires_at <= now() + interval '15 minutes');
revoke all on public.phone_scan_tickets from anon, authenticated;
grant insert on public.phone_scan_tickets to authenticated;

-- The phone page: code → where to upload and the one-time upload token (only while the ticket is valid)
create or replace function public.phone_scan_ticket(p_code text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare t public.phone_scan_tickets;
begin
  delete from public.phone_scan_tickets where expires_at < now() - interval '1 day';
  if p_code is null or p_code !~ '^[a-z0-9]{12,40}$' then return null; end if;
  select * into t from public.phone_scan_tickets where code = p_code and expires_at > now();
  if not found then return null; end if;
  return json_build_object('path', t.path, 'token', t.token, 'expires_at', t.expires_at);
end;
$$;
revoke all on function public.phone_scan_ticket(text) from public;
grant execute on function public.phone_scan_ticket(text) to anon, authenticated;
