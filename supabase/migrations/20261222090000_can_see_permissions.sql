-- "Can see" permissions: view_cost_profit (cost prices, cost of goods, profit, margins)
-- and view_salaries (salary amounts outside the Salary page).
--
-- 1. my_perm: the role defaults now include the two new keys, matching ROLE_PRESETS in
--    assets/js/rbac.js (admin, accountant, viewer: both; store_manager: cost only;
--    sales_employee: neither). Per-person choices on the Access screen still win.
-- 2. The AI only reads through ai_query / ai_snapshot / biz_insights with the person's own
--    sign-in, so it gets no cost, profit or salary figures they are not allowed to see.
--
-- The app hides the same figures on screen. Product and payroll rows still reach the phone
-- for the app's own sums (stock, cash drawer), so this is not yet a server-side wall for
-- the raw tables.

create or replace function public.my_perm(p_perm text)
 returns boolean
 language plpgsql
 stable security definer
 set search_path to ''
as $function$
declare
  u record;
begin
  select role, status, permissions into u
    from public.platform_users where id = (auth.uid())::text limit 1;
  if not found then return false; end if;
  if u.role = 'primary_admin' then return true; end if;
  if coalesce(u.status, '') not in ('active', 'pending_deletion') then return false; end if;
  if u.permissions is not null and jsonb_typeof(u.permissions) = 'object' and u.permissions ? p_perm then
    return coalesce(u.permissions->>p_perm, '') not in ('', 'false', '0', 'null');
  end if;
  -- Keep in step with ROLE_PRESETS in assets/js/rbac.js
  return p_perm = any (case u.role
    when 'admin' then array[
      'create_sales','edit_sales','delete_sales',
      'create_products','edit_products','delete_products',
      'manage_inventory','manage_customers','manage_suppliers',
      'manage_payroll','manage_users',
      'view_reports','export_reports','view_financial',
      'view_cost_profit','view_salaries',
      'manage_expenses','approve_transactions',
      'create_quotations','manage_purchases',
      'access_settings','access_ai',
      'manage_branches','view_audit_logs']
    when 'accountant' then array[
      'view_reports','export_reports','view_financial',
      'view_cost_profit','view_salaries',
      'manage_expenses','manage_payroll','create_quotations','access_ai']
    when 'store_manager' then array[
      'create_products','edit_products','manage_inventory',
      'manage_suppliers','manage_purchases','view_reports','create_quotations',
      'view_cost_profit']
    when 'sales_employee' then array['create_sales','create_quotations','manage_customers']
    when 'viewer' then array['view_reports','view_financial','view_audit_logs',
      'view_cost_profit','view_salaries']
    else array[]::text[] end);
end $function$;

-- ai_query: columns the person may not see are taken out of the view's column list, so
-- they are not returned by default, and naming one gets a plain "no permission" answer.
do $mig$
declare d text; n text;
begin
  d := pg_get_functiondef('public.ai_query(jsonb)'::regprocedure);
  if position('v_gone' in d) > 0 then return; end if;   -- already done

  n := replace(d, '  f jsonb; g text; m jsonb; o jsonb;',
                  E'  f jsonb; g text; m jsonb; o jsonb;\n  v_gone text[] := ''{}'';');
  if n = d then raise exception 'ai_query: declare anchor not found'; end if;
  d := n;

  n := replace(d, '  v_datecol := ai.date_column(v_view);',
E'  -- Cost, profit and salary columns need view_cost_profit / view_salaries
  if not public.my_perm(''view_cost_profit'') then
    v_gone := v_gone || array[''cost'',''stock_value_cost'',''margin_pct'',''unit_cost'',''line_cost'',''line_profit'',
      ''cost_price'',''cogs_known'',''cogs_coverage_pct'',''gross_profit_known_cogs'',''net_profit_known_cogs''];
  end if;
  if not public.my_perm(''view_salaries'') then
    v_gone := v_gone || array[''monthly_salary'',''base_salary'',''bonus'',''deduction'',''loan_deduction'',''net_pay'',
      ''payroll'',''net_profit_known_cogs''];
  end if;
  if array_length(v_gone, 1) is not null then
    if exists (select 1 from (
        select x->>''column'' c from jsonb_array_elements(coalesce(spec->''filters'', ''[]'')) x
        union all select x->>''column'' from jsonb_array_elements(coalesce(spec->''metrics'', ''[]'')) x
        union all select x->>''column'' from jsonb_array_elements(coalesce(spec->''order_by'', ''[]'')) x
        union all select x from jsonb_array_elements_text(coalesce(spec->''group_by'', ''[]'')) x
        union all select x from jsonb_array_elements_text(case when jsonb_typeof(spec->''columns'') = ''array'' then spec->''columns'' else ''[]'' end) x
      ) r where r.c = any (v_gone) and v_cols ? r.c) then
      raise exception ''This person does not have permission to see cost prices, profit or salaries. Answer without them and say the business owner can give access.'';
    end if;
    v_cols := v_cols - v_gone;
  end if;
  v_datecol := ai.date_column(v_view);');
  if n = d then raise exception 'ai_query: date_column anchor not found'; end if;
  execute n;
end $mig$;

-- ai_snapshot: stock value at cost only with view_cost_profit
do $mig$
declare d text; n text;
begin
  d := pg_get_functiondef('public.ai_snapshot()'::regprocedure);
  if position('my_perm' in d) > 0 then return; end if;
  n := replace(d, '''value_at_cost'', round(coalesce(sum(stock_value_cost), 0), 2)',
                  '''value_at_cost'', case when public.my_perm(''view_cost_profit'') then round(coalesce(sum(stock_value_cost), 0), 2) end');
  if n = d then raise exception 'ai_snapshot: anchor not found'; end if;
  execute n;
end $mig$;

-- Saved insights: the dead-stock list carries each product's value at cost
drop policy if exists own_biz_select on public.biz_insights;
create policy own_biz_select on public.biz_insights for select
  using (business_id = public.my_business_id()
         and (kind <> 'dead_stock' or public.my_perm('view_cost_profit')));
