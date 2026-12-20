-- record_sale: also require the "Create Sales" permission.
--
-- record_sale runs as SECURITY DEFINER, so the table guards from
-- 20261220090000_money_permissions.sql do not see it. It already refused
-- accounts that are not active (pending approval, suspended), but an approved
-- staff member whose owner had unticked "Create Sales" could still record sales
-- through it. This adds that check right after the existing "not active" check.
--
-- The rest of the function is left exactly as it is: the change is made to the
-- function's current text, so it cannot undo fixes from other migrations.
-- A refusal is raised (not skipped): this is a direct call, not the upload
-- queue, and the app shows the message as an error (Sales, DB.rpc).

do $mig$
declare
  d text := pg_get_functiondef('public.record_sale(jsonb)'::regprocedure);
  anchor constant text := $a$raise exception 'Your account is not active yet, so it can''t record sales.' using errcode = '42501';
  end if;$a$;
  added constant text := $b$
  if not public.my_perm('create_sales') then
    raise exception 'You don''t have permission to make sales. Ask the business owner.' using errcode = '42501';
  end if;$b$;
begin
  if position('my_perm(''create_sales'')' in d) > 0 then
    return;  -- already there
  end if;
  if position(anchor in d) = 0 then
    raise exception 'record_sale has changed: could not find the account check to add the permission check after';
  end if;
  execute replace(d, anchor, anchor || added);
end $mig$;
