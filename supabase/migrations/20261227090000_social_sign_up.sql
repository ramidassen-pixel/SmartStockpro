-- Sign in / sign up with Google or Facebook
--
-- 1) provision_profile_on_confirm made every newly confirmed account without
--    sign-up details the owner of a new business. A Google/Facebook account
--    never has those details, so it must be asked first: create or join. Now the
--    trigger only acts on the app's own sign-up forms, which always send a role
--    and business id. Email sign-up works exactly as before.
-- 2) finish_signup: what the app calls with the answer. It runs on the server
--    because the app cannot insert these rows itself (the insert rules on
--    platform_businesses and platform_users fail with "infinite recursion").
--      * Create: a new business, owned by the caller.
--      * Join: always sales_employee + pending, so the owner must still approve.
--    It only ever acts for the signed-in caller, and never changes a profile
--    that already exists.
-- 3) provision_profile: the inserts both of them share. Not callable by the app.
--
-- Safe to apply before the app update: the old app never calls finish_signup.

create or replace function public.provision_profile(
  p_uid text, p_email text, p_name text, p_phone text, p_owner boolean, p_biz text, p_bizname text)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  if p_owner then
    insert into public.platform_businesses
      (id, name, owner_name, owner_email, owner_phone, currency, country, status, plan, registered_at, last_active_at, user_count)
    values
      (p_biz, p_bizname, p_name, p_email, p_phone, '$', 'Liberia', 'active', 'free', now(), now(), 1)
    on conflict (id) do nothing;

    insert into public.biz_settings (business_id, data, updated_at)
    values (p_biz, jsonb_build_object(
      'bizName', p_bizname, 'currency', '$', 'bizPhone', p_phone, 'bizEmail', p_email,
      'expenseCategories', jsonb_build_array('General','Rent','Utilities','Transport','Salaries','Supplies')
    ), now())
    on conflict (business_id) do nothing;

    insert into public.biz_invoice_counters (business_id, next_number, prefix, pad_length, updated_at)
    values (p_biz, 1, 'INV-', 6, now())
    on conflict (business_id) do nothing;

    insert into public.biz_categories (business_id, categories, updated_at)
    values (p_biz, '["General","Materials","Tools","Services"]'::jsonb, now())
    on conflict (business_id) do nothing;
  end if;

  insert into public.platform_users
    (id, business_id, name, email, phone, role, status, registered_at, last_login_at, app_version)
  values
    (p_uid, p_biz, p_name, p_email, p_phone,
     case when p_owner then 'primary_admin' else 'sales_employee' end,
     case when p_owner then 'active' else 'pending' end,
     now(), now(), 'V5')
  on conflict (id) do nothing;
end;
$$;

revoke execute on function public.provision_profile(text, text, text, text, boolean, text, text)
  from public, anon, authenticated;

create or replace function public.provision_profile_on_confirm()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  m         jsonb;
  v_biz     text;
  v_owner   boolean;
  v_name    text;
  v_owner_email text;
  v_has_members boolean;
begin
  -- Only act at the moment of confirmation
  if tg_op = 'UPDATE' then
    if old.email_confirmed_at is not null or new.email_confirmed_at is null then
      return new;
    end if;
  else
    if new.email_confirmed_at is null then
      return new;
    end if;
  end if;

  m       := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  v_biz   := nullif(m->>'business_id','');

  -- Not from the app's sign-up forms, or confirmed through Google/Facebook (also
  -- when someone else had started an email sign-up with that address): the app
  -- asks this person what they want, then calls finish_signup.
  if (v_biz is null and nullif(m->>'role','') is null)
     or exists (select 1 from auth.identities i
                 where i.user_id = new.id and i.provider not in ('email', 'phone')) then
    return new;
  end if;

  v_owner := coalesce(nullif(m->>'role',''), 'primary_admin') = 'primary_admin';
  v_name  := coalesce(nullif(m->>'name',''), split_part(new.email, '@', 1));

  if v_owner then
    if v_biz is not null then
      select b.owner_email,
             exists (select 1 from platform_users u where u.business_id = b.id)
        into v_owner_email, v_has_members
        from platform_businesses b where b.id = v_biz;
      if found and (v_has_members or lower(coalesce(v_owner_email,'')) <> lower(new.email)) then
        v_biz := null;  -- not theirs to own: give them a fresh business
      end if;
    end if;
    if v_biz is null then
      v_biz := 'BIZ-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 11));
    end if;
  else
    -- Joining: the business must exist; never fail the confirmation itself
    if v_biz is null or not exists (select 1 from platform_businesses where id = v_biz) then
      return new;
    end if;
  end if;

  perform public.provision_profile(new.id::text, new.email, v_name, coalesce(m->>'phone', ''), v_owner, v_biz,
    coalesce(nullif(m->>'business_name',''), v_name || '''s Business'));
  return new;
end;
$function$;

revoke execute on function public.provision_profile_on_confirm() from public, anon, authenticated;

-- Returns 'ok', 'exists' (already has a profile, left as it is) or 'no_business'
create or replace function public.finish_signup(p_join boolean, p_business text, p_name text, p_phone text default '')
returns text
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid   uuid := auth.uid();
  v_email text;
  v_name  text := left(btrim(coalesce(p_name, '')), 120);
  v_bizname text := left(btrim(coalesce(p_business, '')), 120);
  v_biz   text;
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  perform pg_advisory_xact_lock(hashtext('finish_signup'), hashtext(v_uid::text));  -- a double tap makes one business
  if exists (select 1 from platform_users where id = v_uid::text) then
    return 'exists';
  end if;

  select u.email into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if coalesce(v_email, '') = '' then
    raise exception 'A confirmed email address is required';
  end if;
  if v_name = '' or v_bizname = '' then
    raise exception 'Name and business name are required';
  end if;

  if p_join is true then
    select f.id into v_biz from find_business_by_name(p_business) f;
    if v_biz is null then
      return 'no_business';
    end if;
  else
    v_biz := 'BIZ-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 11));
  end if;

  perform public.provision_profile(v_uid::text, v_email, v_name, left(btrim(coalesce(p_phone, '')), 40),
    p_join is not true, v_biz, v_bizname);
  return 'ok';
end;
$$;

revoke execute on function public.finish_signup(boolean, text, text, text) from public, anon;
grant  execute on function public.finish_signup(boolean, text, text, text) to authenticated;
