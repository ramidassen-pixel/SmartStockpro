/* === finance.js === */
var Finance = {
  // Money in and out from the same ledger as the Cash Accounts page (DB.cashLedger), which counts
  // each payment once. (Every sale also saves an "Initial payment" record, so adding paid invoices
  // AND payments counted most sales twice.) With Cash Accounts set up (opening balance + start date)
  // this is the real balance; without it, an estimate from everything recorded since the first sale.
  _cash: function() {
    var tracked = !!(DB.cashReady && DB.cashReady());
    var ledger  = DB.cashLedger(tracked ? undefined : '0000-01-01');
    var by = {};
    ledger.forEach(function(l){ by[l.kind] = (by[l.kind]||0) + l.amount; });
    function k(n) { return Math.round((by[n]||0)*100)/100; }
    var r = {
      tracked:   tracked,
      fromSales: k('sale'),                       // paid at the time of sale
      collected: k('collection'),                 // paid later on credit sales
      expenses: -k('expense'),
      salary:   -k('salary'),
      supplier: -k('supplier'),
      other:     k('opening') + k('owner') + k('paid_out') + k('adjustment') + k('transfer'),
      balance:   Math.round(ledger.reduce(function(a,l){ return a+l.amount; }, 0)*100)/100,
    };
    r.totalIn  = r.fromSales + r.collected;
    r.totalOut = r.expenses + r.salary + r.supplier;
    return r;
  },

  // ── Period ────────────────────────────────────────────────────────────────
  period: 'month',
  PERIODS: [['month','This month'],['last','Last month'],['year','This year'],['all','All time']],
  setPeriod: function(p) { Finance.period = p; Finance.render(); },
  // First and last day of the chosen period
  _range: function() {
    var t = Utils.today(), y = parseInt(t.slice(0,4)), m = parseInt(t.slice(5,7));
    if (Finance.period === 'all')  return ['', '9999-12-31'];
    if (Finance.period === 'year') return [y+'-01-01', y+'-12-31'];
    if (Finance.period === 'last') { m--; if (!m) { m = 12; y--; } }
    var ym = y+'-'+String(m).padStart(2,'0');
    return [ym+'-01', ym+'-31'];
  },
  _periodText: function() {
    var r = Finance._range(), t = Utils.today();
    if (Finance.period === 'all') return 'All time';
    if (Finance.period === 'year') return r[0].slice(0,4)+', up to '+Utils.date(t);
    return new Date(r[0]+'T12:00:00').toLocaleDateString('en-US', { month:'long', year:'numeric' })+(Finance.period === 'month' ? ', up to '+Utils.date(t) : '');
  },

  // Sales, costs and profit of the period. The page and the printout both use these.
  //   net profit = sales − cost of goods − expenses − salaries paid − fixed costs for every day they ran
  _figures: function() {
    var r = Finance._range(), today = Utils.today(), n = function(v) { return parseFloat(v)||0; };
    var r2 = function(v) { return Math.round(v*100)/100; };
    var inP = function(d) { d = String(d||'').slice(0,10); return d >= r[0] && d <= r[1]; };
    var f = {};
    f.sales      = DB.getSales().filter(function(s){ return inP(s.date); });
    f.expenses   = DB.getExpenses().filter(function(e){ return inP(e.date); });
    f.totalSales = r2(f.sales.reduce(function(a,s){ return a+n(s.total); }, 0));
    f.totalCOGS  = r2(f.sales.reduce(function(a,s){
      return a+(s.items||[]).reduce(function(b,i){ return b+n(i.cost)*(parseInt(i.qty)||1); }, 0);
    }, 0));
    f.grossProfit = r2(f.totalSales - f.totalCOGS);
    f.manualExp  = r2(f.expenses.reduce(function(a,e){ return a+n(e.amount); }, 0));
    f.salary     = r2(DB.getPayroll().filter(function(p){ return inP(p.date || p.paidAt); })
      .reduce(function(a,p){ return a+n(p.netPay || p.amount); }, 0));
    // A fixed cost's daily share is its total divided by all its calendar days, so every day counts
    f.fixed      = r2(DB.getAllocations().reduce(function(a,x){
      if (!x.startDate) return a;
      var from = x.startDate > r[0] ? x.startDate : r[0];
      var to   = [x.endDate || today, r[1], today].sort()[0];
      return from > to ? a : a+n(x.daily)*(Math.round((new Date(to)-new Date(from))/86400000)+1);
    }, 0));
    f.totalExp   = r2(f.manualExp + f.salary + f.fixed);
    f.netProfit  = r2(f.grossProfit - f.totalExp);
    f.grossMargin = f.totalSales > 0 ? (f.grossProfit/f.totalSales*100).toFixed(1) : '0.0';
    f.netMargin   = f.totalSales > 0 ? (f.netProfit/f.totalSales*100).toFixed(1) : '0.0';
    var nc = Finance._noCost(f.sales);
    f.noCostRev = r2(nc.rev); f.noCostProds = nc.prods;
    f.noCostPct = f.totalSales > 0 ? nc.rev/f.totalSales*100 : 0;
    // Money received in the period, under the method it was really paid with
    var by = {};
    SalesMethods.lines(r).forEach(function(l){ if (l.key !== 'credit') by[l.key] = (by[l.key]||0)+l.amount; });
    f.methods = SalesMethods.keys().filter(function(k){ return by[k] > 0; })
      .map(function(k){ return { name: SalesMethods.meta(k).name, amount: r2(by[k]) }; });
    f.collected = r2(f.methods.reduce(function(a,m){ return a+m.amount; }, 0));
    return f;
  },

  // Revenue from items sold without a cost price. Those add nothing to COGS, so profit looks
  // too high. A sale with no item lines counts in full; item shares are taken after discount.
  _noCost: function(sales) {
    var rev = 0, prods = {};
    sales.forEach(function(s){
      var total = parseFloat(s.total)||0, items = s.items||[];
      var lineRev = items.reduce(function(a,i){ return a+(parseFloat(i.price)||0)*(parseInt(i.qty)||1); }, 0);
      if (!items.length || lineRev <= 0) { rev += total; return; }
      items.forEach(function(i){
        if ((parseFloat(i.cost)||0) > 0) return;
        var r = (parseFloat(i.price)||0)*(parseInt(i.qty)||1);
        rev += total * r / lineRev;
        if (i.name) prods[i.name] = (prods[i.name]||0) + r;
      });
    });
    return { rev: rev, prods: prods };
  },

  render: function() {
    var pg = Utils.get('pg-finance');
    if (!pg) return;
    var settings  = DB.getSettings();
    var cur       = settings.currency || '$';
    // Follows the owner's Access screen (this page itself needs View Financial Data)
    var seeProfit   = Finance._can('view_cost_profit');   // cost of goods, profit, margins
    var seeSalary   = Finance._can('view_salaries');      // salary totals
    var mask        = '— — —';
    var F = Finance._figures();
    var sales = F.sales, expenses = F.expenses, totalSales = F.totalSales, totalCOGS = F.totalCOGS;
    var grossProfit = F.grossProfit, grossMargin = F.grossMargin, netProfit = F.netProfit, netMargin = F.netMargin;
    var manualExp = F.manualExp, allocTot = F.fixed;

    // An item sold without a cost price adds nothing to COGS, so profit looks too high
    var noCostRev = F.noCostRev, noCostProds = F.noCostProds, noCostPct = F.noCostPct;
    var costedRev    = totalSales - noCostRev;
    var costedMargin = costedRev > 0 ? ((costedRev-totalCOGS)/costedRev*100).toFixed(1) : null;
    var costWarn     = noCostPct >= 5;                   // under 5% the margins are close enough
    var tooHigh      = noCostPct >= 50;                  // most sales have no cost: the margin means nothing

    // ── F. CASH AVAILABLE ────────────────────────────────────────────────────
    // Taken from the same money ledger as the Cash Accounts page (DB.cashLedger), which counts
    // each payment once. (Every sale also saves an "Initial payment" record, so adding paid
    // invoices AND payments counted most sales twice.)
    // With Cash Accounts set up (an opening balance and start date) this is the real balance;
    // without it, it is an estimate from everything recorded since the first sale.
    var cash = Finance._cash();
    var cashTracked = cash.tracked, cashFromSales = cash.fromSales, debtCollected = cash.collected;
    var expCashOut = cash.expenses, salaryPaid = cash.salary, supplierPaid = cash.supplier, otherMoves = cash.other;
    var totalCashIn = cash.totalIn, totalCashOut = cash.totalOut, cashAvailable = cash.balance;

    // Outstanding debt (credit still owed now, whatever the period)
    var creditOutstanding = DB.getSales().filter(function(s){ return s.status!=='Paid'; })
      .reduce(function(a,s){ return a+(parseFloat(s.balance)||0); }, 0);

    // ── HERO CARDS (4 big cards) ─────────────────────────────────────────────
    var heroCards = '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;padding:0 14px;margin-bottom:16px">'
      // Total Sales — Gold
      + Finance._heroCard('💰','TOTAL SALES',Utils.cur(totalSales,cur),sales.length+' invoices','var(--g)','var(--gb)','var(--g)')
      // Cash Available — Blue
      + Finance._heroCard('💵','CASH AVAILABLE',Utils.cur(cashAvailable,cur),cashTracked?'Now, in Cash Accounts':'Now, estimate from records','var(--in)','var(--inb)','var(--in)')
      // Gross Profit — Green
      + (!seeProfit ? '' : Finance._heroCard('📈','GROSS PROFIT',Utils.cur(grossProfit,cur),tooHigh?'⚠️ Too high: few sales have a cost':grossMargin+'% margin'+(costWarn?' ⚠️':''),grossProfit>=0?'var(--ok)':'var(--er)',grossProfit>=0?'var(--okb)':'var(--erb)',grossProfit>=0?'var(--ok)':'var(--er)')
      // Net Profit — Green or Red
      + Finance._heroCard(netProfit>=0?'✅':'📉','NET PROFIT',Utils.cur(netProfit,cur),tooHigh?'⚠️ Too high: few sales have a cost':netMargin+'% margin'+(costWarn?' ⚠️':''),netProfit>=0?'var(--ok)':'var(--er)',netProfit>=0?'var(--okb)':'var(--erb)',netProfit>=0?'var(--ok)':'var(--er)'))
      + '</div>';

    // ── WARNING: SALES WITH NO COST PRICE ────────────────────────────────────
    var missingTop = Object.keys(noCostProds).sort(function(a,b){ return noCostProds[b]-noCostProds[a]; }).slice(0,5);
    var costWarnHtml = costWarn && seeProfit ? '<div class="sec"><div class="card card-body" style="border:1px solid var(--wa);background:var(--wab)">'
      + '<div style="font-size:14px;font-weight:800;color:var(--wa);margin-bottom:6px">⚠️ '+noCostPct.toFixed(0)+'% of sales have no cost price</div>'
      + '<div style="font-size:12px;color:var(--t2);line-height:1.5">'+Utils.cur(noCostRev,cur)+' of sales were recorded without a cost price, so cost of goods is too low and the profit and margins below are too high.'
      + (costedMargin!==null ? ' On the sales that do have a cost, gross margin is <strong style="color:var(--t1)">'+costedMargin+'%</strong>.' : '')
      + '</div>'
      + (missingTop.length ? '<div style="font-size:11px;font-weight:800;color:var(--t3);text-transform:uppercase;letter-spacing:.08em;margin:10px 0 4px">Biggest sellers with no cost</div>'
          + missingTop.map(function(n){ return '<div style="display:flex;justify-content:space-between;font-size:12px;padding:3px 0"><span style="color:var(--t1)">'+Utils.esc(n)+'</span><span style="color:var(--t2)">'+Utils.cur(noCostProds[n],cur)+' sold</span></div>'; }).join('')
        : '')
      + '<button class="btn-ghost btn-sm" style="margin-top:10px" onclick="Router.go(\'products\')">Add cost prices in Products →</button>'
      + '</div></div>' : '';

    // ── FULL P&L STATEMENT ───────────────────────────────────────────────────
    function plRow(label, val, color, isBold, isBig) {
      var borderTop = isBold ? ';border-top:2px solid var(--bd2);padding-top:10px;margin-top:6px' : '';
      var fontSize  = isBig  ? 'font-size:17px' : 'font-size:13px';
      return '<div style="display:flex;justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--bd)'+borderTop+'">'
        + '<span style="'+fontSize+';color:'+(isBold?'var(--t1)':'var(--t2)')+';font-weight:'+(isBold?'800':'500')+'">'+label+'</span>'
        + '<span style="'+fontSize+';font-weight:'+(isBold?'900':'700')+';color:'+color+';font-family:var(--fm)">'+val+'</span>'
        + '</div>';
    }

    var plHtml = !seeProfit ? '' : '<div class="sec">'
      + '<div class="sec-title">📊 Profit &amp; Loss Statement</div>'
      + '<div class="card card-body">'
      + plRow('Total Sales Revenue',          Utils.cur(totalSales,cur),  'var(--g)')
      + plRow('Cost of Goods Sold (COGS)',    '('+Utils.cur(totalCOGS,cur)+')',   'var(--er)')
      + plRow('GROSS PROFIT',                 Utils.cur(grossProfit,cur)+' ('+grossMargin+'%)', grossProfit>=0?'var(--ok)':'var(--er)', true, true)
      + plRow('Expenses',                     '('+Utils.cur(manualExp,cur)+')',  'var(--er)')
      + (F.salary>0 ? plRow('Salaries paid', seeSalary ? '('+Utils.cur(F.salary,cur)+')' : mask, 'var(--er)') : '')
      + (allocTot>0 ? plRow('Allocated fixed costs', '('+Utils.cur(allocTot,cur)+')', 'var(--wa)') : '')
      + (F.salary>0 && !seeSalary ? '' : plRow('Total Expenses', '('+Utils.cur(F.totalExp,cur)+')', 'var(--er)'))
      + plRow('NET PROFIT',                   Utils.cur(netProfit,cur)+' ('+netMargin+'%)', netProfit>=0?'var(--ok)':'var(--er)', true, true)
      + '</div></div>';

    // ── COGS BREAKDOWN ───────────────────────────────────────────────────────
    var prodCOGS = {};
    sales.forEach(function(s){
      (s.items||[]).forEach(function(item){
        if (!prodCOGS[item.name]) prodCOGS[item.name]={sold:0,cost:0,rev:0};
        prodCOGS[item.name].sold += parseInt(item.qty)||1;
        prodCOGS[item.name].cost += (parseFloat(item.cost)||0)*(parseInt(item.qty)||1);
        prodCOGS[item.name].rev  += (parseFloat(item.price)||0)*(parseInt(item.qty)||1);
      });
    });
    var cogsKeys = Object.keys(prodCOGS).sort(function(a,b){ return prodCOGS[b].cost-prodCOGS[a].cost; }).slice(0,10);

    var cogsHtml = cogsKeys.length && seeProfit ? '<div class="sec">'
      + '<div class="sec-title">🏷️ COGS Breakdown by Product</div>'
      + '<div class="card">'
      + '<div style="display:grid;grid-template-columns:1fr auto auto auto;gap:4px;padding:8px 14px;border-bottom:1px solid var(--bd);font-size:10px;font-weight:800;color:var(--t3);text-transform:uppercase;letter-spacing:.08em">'
      + '<span>Product</span><span style="text-align:right">Sold</span><span style="text-align:right">Avg cost</span><span style="text-align:right">Total Cost</span></div>'
      + cogsKeys.map(function(k){
          var p=prodCOGS[k];
          var margin = p.rev>0 ? ((p.rev-p.cost)/p.rev*100).toFixed(0) : '0';
          return '<div style="display:grid;grid-template-columns:1fr auto auto auto;gap:4px;padding:9px 14px;border-bottom:1px solid var(--bd);align-items:center">'
            + '<div><div style="font-size:13px;font-weight:600;color:var(--t1)">'+Utils.esc(k)+'</div>'
            + '<div style="font-size:10px;color:var(--ok)">'+margin+'% margin</div></div>'
            + '<div style="text-align:right;font-size:12px;color:var(--t2)">×'+p.sold+'</div>'
            + '<div style="text-align:right;font-size:12px;color:var(--t2)">'+Utils.cur(p.sold ? p.cost/p.sold : 0,cur)+'</div>'
            + '<div style="text-align:right;font-size:13px;font-weight:700;color:var(--er)">'+Utils.cur(p.cost,cur)+'</div>'
            + '</div>';
        }).join('')
      + '<div style="display:flex;justify-content:space-between;padding:10px 14px;background:var(--bg3);font-weight:800;font-size:13px">'
      + '<span style="color:var(--t1)">TOTAL COGS</span><span style="color:var(--er);font-family:var(--fm)">'+Utils.cur(totalCOGS,cur)+'</span></div>'
      + '</div></div>' : '';

    // ── CASH AVAILABLE BREAKDOWN ─────────────────────────────────────────────
    function cashRow(label, val, color, note) {
      return '<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--bd)">'
        + '<div><span style="font-size:13px;color:var(--t2)">'+label+'</span>'+(note?'<div style="font-size:10px;color:var(--t3);margin-top:1px">'+note+'</div>':'')+'</div>'
        + '<span style="font-size:14px;font-weight:700;color:'+color+';font-family:var(--fm)">'+val+'</span>'
        + '</div>';
    }

    var cashHtml = '<div class="sec">'
      + '<div class="sec-title">💵 Cash Available Now</div>'
      + '<div class="card card-body">'
      + '<div style="font-size:11px;color:var(--t3);margin-bottom:10px">'+(cashTracked
          ? 'From Cash Accounts since '+Utils.date(DB.cashStart())+' (drawer, Mobile Money and bank together).'
          : 'Worked out from what was recorded since the first sale. It is not a count, and it has no opening balance.')+'</div>'
      + (cashTracked && !DB.getCashEntries().some(function(e){ return e.type === 'opening'; })
          ? '<div style="font-size:12px;color:var(--wa);background:var(--wab);border-radius:var(--r8);padding:9px 11px;margin-bottom:10px;line-height:1.5">⚠️ No opening balance was entered, so this leaves out the money you already had on '+Utils.date(DB.cashStart())+'. Count each account on the Cash Accounts page to correct it.'
            + '<br><button class="btn-ghost btn-sm" style="margin-top:7px" onclick="Router.go(\'cash\')">Open Cash Accounts →</button></div>' : '')
      + '<div style="font-size:10px;font-weight:800;color:var(--ok);text-transform:uppercase;letter-spacing:.1em;margin-bottom:8px;padding-bottom:6px;border-bottom:1px solid var(--bd)">CASH IN</div>'
      + cashRow('Paid at the time of sale', Utils.cur(cashFromSales,cur), 'var(--ok)')
      + (debtCollected>0 ? cashRow('Debt Collections', Utils.cur(debtCollected,cur), 'var(--ok)', 'Paid later on credit sales') : '')
      + '<div style="display:flex;justify-content:space-between;padding:8px 0;font-weight:800;font-size:14px;border-top:1px solid var(--bd2);margin-top:4px">'
      + '<span style="color:var(--t1)">Total Cash In</span><span style="color:var(--ok);font-family:var(--fm)">'+Utils.cur(totalCashIn,cur)+'</span></div>'
      + '<div style="font-size:10px;font-weight:800;color:var(--er);text-transform:uppercase;letter-spacing:.1em;margin:14px 0 8px;padding-top:10px;border-top:1px solid var(--bd)">CASH OUT</div>'
      + cashRow('Expenses Paid', Utils.cur(expCashOut,cur), 'var(--er)')
      + (salaryPaid>0 ? cashRow('Salary Payments', seeSalary ? Utils.cur(salaryPaid,cur) : mask, 'var(--er)') : '')
      + (supplierPaid>0 ? cashRow('Supplier Payments', Utils.cur(supplierPaid,cur), 'var(--er)', 'Paid on supplier bills') : '')
      + '<div style="display:flex;justify-content:space-between;padding:8px 0;font-weight:800;font-size:14px;border-top:1px solid var(--bd2);margin-top:4px">'
      + '<span style="color:var(--t1)">Total Cash Out</span><span style="color:var(--er);font-family:var(--fm)">'+Utils.cur(totalCashOut,cur)+'</span></div>'
      + (Math.abs(otherMoves)>=0.01 ? cashRow('Opening balances, owner money &amp; count adjustments', Utils.cur(otherMoves,cur), otherMoves>=0?'var(--ok)':'var(--er)', 'Entered on the Cash Accounts page') : '')
      + '<div style="display:flex;justify-content:space-between;padding:12px 0;font-weight:900;font-size:18px;border-top:2px solid var(--in);margin-top:6px">'
      + '<span style="color:var(--t1)">CASH AVAILABLE</span><span style="color:var(--in);font-family:var(--fm)">'+Utils.cur(cashAvailable,cur)+'</span></div>'
      + (creditOutstanding>0 ? '<div style="font-size:11px;color:var(--wa);font-weight:600;margin-top:4px">⚠️ '+Utils.cur(creditOutstanding,cur)+' still owed by customers (not included in cash)</div>' : '')
      + (cashTracked ? '' : '<button class="btn-ghost btn-sm" style="margin-top:10px" onclick="Router.go(\'cash\')">Set up Cash Accounts to track real cash →</button>')
      + '</div></div>';

    // ── PAYMENT METHOD BREAKDOWN ─────────────────────────────────────────────
    var payHtml = !F.methods.length ? '' : '<div class="sec">'
      + '<div class="sec-title">💳 Money Received by Payment Method</div>'
      + '<div class="card card-body">'
      + F.methods.map(function(m){
          var pct = F.collected>0 ? Math.round((m.amount/F.collected)*100) : 0;
          return '<div style="margin-bottom:12px">'
            + '<div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:5px">'
            + '<span style="color:var(--t2)">'+Utils.esc(m.name)+'</span>'
            + '<span style="color:var(--ok);font-weight:700">'+Utils.cur(m.amount,cur)+' · '+pct+'%</span></div>'
            + '<div class="progress" style="height:7px"><div class="progress-fill" style="width:'+pct+'%;background:var(--ok)"></div></div>'
            + '</div>';
        }).join('')
      + '<div style="font-size:11px;color:var(--t3)">Includes debt payments received in this period.</div>'
      + '</div></div>';

    // ── EXPENSE BREAKDOWN ────────────────────────────────────────────────────
    var expCats = {};
    expenses.forEach(function(e){ expCats[e.category]=(expCats[e.category]||0)+(parseFloat(e.amount)||0); });

    var expHtml = Object.keys(expCats).length ? '<div class="sec">'
      + '<div class="sec-title">💸 Expense Breakdown</div>'
      + '<div class="card card-body">'
      + Object.keys(expCats).sort(function(a,b){ return expCats[b]-expCats[a]; }).map(function(cat){
          var pct = manualExp>0 ? Math.round((expCats[cat]/manualExp)*100) : 0;
          return '<div style="margin-bottom:12px">'
            + '<div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:5px">'
            + '<span style="color:var(--t2)">'+Utils.esc(cat)+'</span>'
            + '<span style="color:var(--er);font-weight:700">'+Utils.cur(expCats[cat],cur)+' · '+pct+'%</span></div>'
            + '<div class="progress" style="height:7px"><div class="progress-fill" style="width:'+pct+'%;background:var(--er)"></div></div>'
            + '</div>';
        }).join('')
      + '<div style="display:flex;justify-content:space-between;padding:8px 0;margin-top:6px;border-top:2px solid var(--bd2);font-weight:800;font-size:14px">'
      + '<span style="color:var(--t1)">Total</span>'
      + '<span style="color:var(--er);font-family:var(--fm)">'+Utils.cur(manualExp,cur)+'</span></div>'
      + (F.salary>0||allocTot>0 ? '<div style="font-size:11px;color:var(--t3)">Salaries and allocated fixed costs are not included here.</div>' : '')
      + '</div></div>' : '';

    // ── REVENUE TREND ────────────────────────────────────────────────────────
    var chartHtml = '<div class="sec"><div class="chart-wrap">'
      + '<div class="chart-title">Revenue Trend (6 Months)</div>'
      + '<div class="chart-sub">'+cur+' sales per month</div>'
      + Charts.monthBars(DB.getSales(),cur,'gold')+'</div></div>';

    // ── SALARY SUMMARY ───────────────────────────────────────────────────────
    var salHtml = '';
    if (F.salary > 0 && seeSalary) {
      var emps = DB.getEmployees();
      salHtml = '<div class="sec">'
        + '<div class="sec-title">👔 Salary Summary</div>'
        + '<div class="card card-body">'
        + '<div class="report-row"><span class="report-label">Salary Paid (this period)</span><span class="report-val err">'+Utils.cur(F.salary,cur)+'</span></div>'
        + '<div class="report-row"><span class="report-label">Employees</span><span class="report-val">'+emps.length+'</span></div>'
        + '<div class="report-row"><span class="report-label">Monthly Payroll Budget</span><span class="report-val gold">'+Utils.cur(emps.reduce(function(a,e){ return a+(parseFloat(e.salary)||0); },0),cur)+'</span></div>'
        + '</div></div>';
    }

    // ── SUMMARY STATS ROW ────────────────────────────────────────────────────
    var statsHtml = '<div class="sec"><div class="kpi-grid">'
      + '<div class="kpi" style="--kc:var(--g);--kibg:var(--gb)"><div class="kpi-icon">📦</div><div class="kpi-label">Invoices</div><div class="kpi-value">'+sales.length+'</div></div>'
      + '<div class="kpi" style="--kc:var(--ok);--kibg:var(--okb)"><div class="kpi-icon">💳</div><div class="kpi-label">Avg Sale</div><div class="kpi-value">'+Utils.cur(sales.length?totalSales/sales.length:0,cur)+'</div></div>'
      + '<div class="kpi" style="--kc:var(--wa);--kibg:var(--wab)"><div class="kpi-icon">⏳</div><div class="kpi-label">Outstanding</div><div class="kpi-value">'+Utils.cur(creditOutstanding,cur)+'</div></div>'
      + '<div class="kpi" style="--kc:var(--in);--kibg:var(--inb)"><div class="kpi-icon">👥</div><div class="kpi-label">Customers</div><div class="kpi-value">'+DB.getCustomers().length+'</div></div>'
      + '</div></div>';

    // ── ASSEMBLE ─────────────────────────────────────────────────────────────
    pg.innerHTML = '<div class="page-header">'
      + '<div><div class="page-title">Finance</div><div class="page-sub">Cash'+(seeProfit?' &amp; Profit':'')+' Summary · '+Finance._periodText()+'</div></div>'
      + '<div class="page-actions">'+(seeProfit?'<button class="btn-ghost btn-sm" onclick="Finance.printSummary()">🖨 Print</button>':'')+'</div>'
      + '</div>'
      + '<div class="chips" style="padding:0 14px 12px">'+Finance.PERIODS.map(function(p){
          return '<div class="chip'+(Finance.period===p[0]?' active':'')+'" onclick="Finance.setPeriod(\''+p[0]+'\')">'+p[1]+'</div>';
        }).join('')+'</div>'
      + heroCards
      + costWarnHtml
      + plHtml
      + cogsHtml
      + cashHtml
      + payHtml
      + expHtml
      + chartHtml
      + salHtml
      + statsHtml;
  },

  _can: function(k) { return typeof Perms === 'undefined' || !Auth.currentUser || Perms.can(k); },

  // ── HERO CARD HELPER ───────────────────────────────────────────────────────
  _heroCard: function(icon, label, value, sub, color, bg, textColor) {
    return '<div style="background:'+bg+';border:1px solid '+color+'28;border-radius:var(--r14);padding:15px 13px;position:relative;overflow:hidden">'
      + '<div style="position:absolute;top:0;left:0;right:0;height:3px;background:'+color+'"></div>'
      + '<div style="font-size:11px;font-weight:800;color:var(--t3);text-transform:uppercase;letter-spacing:.1em;margin-bottom:8px;font-family:var(--fm)">'+label+'</div>'
      + '<div style="font-size:20px;font-weight:900;color:'+textColor+';letter-spacing:-.02em;line-height:1">'+value+'</div>'
      + '<div style="font-size:10px;color:var(--t3);margin-top:5px">'+sub+'</div>'
      + '</div>';
  },

  // ── PRINT CASH & PROFIT SUMMARY ───────────────────────────────────────────
  printSummary: function() {
    // The printout is mostly profit; it needs See Cost Prices & Profit
    if (!Finance._can('view_cost_profit')) { Toast.show('You don\'t have permission to see profit figures','err'); return; }
    var settings = DB.getSettings();
    var cur      = settings.currency || '$';
    var bizName  = settings.bizName  || 'SmartStock Pro';
    var now      = new Date();
    var F        = Finance._figures();
    var sales = F.sales, totalSales = F.totalSales, totalCOGS = F.totalCOGS, grossProfit = F.grossProfit;
    var manualExp = F.manualExp, allocTot = F.fixed, netProfit = F.netProfit;
    var cash = Finance._cash(), noCostRev = F.noCostRev, noCostPct = F.noCostPct;

    var css = 'body{font-family:Arial,sans-serif;font-size:13px;color:#111;padding:20px;max-width:700px;margin:0 auto}'
      + 'h1{font-size:22px;font-weight:900;margin:0 0 2px}h2{font-size:13px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;border-bottom:2px solid #111;padding-bottom:4px;margin:18px 0 8px}'
      + '.summary{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:12px 0}'
      + '.card{background:#f9f9f9;border:1px solid #ddd;padding:14px;border-radius:4px;border-top:3px solid #ccc}'
      + '.card-gold{border-top-color:#c9a84c}.card-green{border-top-color:#16a34a}.card-blue{border-top-color:#2563eb}.card-er{border-top-color:#dc2626}'
      + '.card label{font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.1em;color:#666;display:block;margin-bottom:4px}'
      + '.card .val{font-size:20px;font-weight:900}.card .sub{font-size:11px;color:#888;margin-top:2px}'
      + 'table{width:100%;border-collapse:collapse;margin:8px 0}th{background:#f0f0f0;border:1px solid #ccc;padding:7px;text-align:left;font-size:12px}'
      + 'td{border:1px solid #ddd;padding:7px;font-size:12px}.right{text-align:right}.bold{font-weight:700}'
      + '.total-row{background:#f5f5f5;font-weight:700}.green{color:#16a34a}.red{color:#dc2626}.gold{color:#c9a84c}.blue{color:#2563eb}'
      + '.sig-line{display:flex;justify-content:space-between;margin-top:36px}'
      + '.sig{flex:1;border-top:1px solid #333;padding-top:6px;font-size:11px;color:#444;margin-right:20px}'
      + '@media print{@page{size:A4;margin:12mm}}';

    var html = '<!DOCTYPE html><html><head><meta charset="UTF-8"><title>Finance Summary</title><style>'+css+'</style></head><body>'
      + '<div style="text-align:center;margin-bottom:10px">'
      + (settings.bizLogo?'<img src="'+settings.bizLogo+'" alt="" style="width:64px;height:64px;object-fit:cover;border-radius:8px;border:1px solid #ddd;margin-bottom:6px"><br>':'')
      + '<strong style="font-size:20px">'+Utils.esc(bizName)+'</strong><br>'
      + (settings.bizAddress?'<span style="font-size:11px;color:#555">'+Utils.esc(settings.bizAddress)+'</span><br>':'')
      + (settings.bizPhone?'<span style="font-size:11px;color:#555">Tel: '+Utils.esc(settings.bizPhone)+'</span><br>':'')
      + '</div>'
      + '<div style="text-align:center;color:#555;font-size:12px">Cash &amp; Profit Summary · '+Finance._periodText()+'</div>'
      + '<div style="color:#666;font-size:11px">Generated: '+now.toLocaleString()+'</div>'
      + '<h2>Key Numbers</h2>'
      + '<div class="summary">'
      + '<div class="card card-gold"><label>Total Sales</label><div class="val gold">'+Utils.cur(totalSales,cur)+'</div><div class="sub">'+sales.length+' invoices</div></div>'
      + '<div class="card card-blue"><label>Cash Available</label><div class="val blue">'+Utils.cur(cash.balance,cur)+'</div><div class="sub">'+(cash.tracked?'Now, in Cash Accounts':'Now, estimate from records')+'</div></div>'
      + '<div class="card card-green"><label>Gross Profit</label><div class="val green">'+Utils.cur(grossProfit,cur)+'</div><div class="sub">After COGS</div></div>'
      + '<div class="card '+(netProfit>=0?'card-green':'card-er')+'"><label>Net Profit</label><div class="val '+(netProfit>=0?'green':'red')+'">'+Utils.cur(netProfit,cur)+'</div><div class="sub">After all expenses</div></div>'
      + '</div>'
      + '<h2>Profit &amp; Loss</h2>'
      + (noCostPct>=5?'<p style="font-size:11px;color:#b45309;margin:4px 0">Note: '+noCostPct.toFixed(0)+'% of sales ('+Utils.cur(noCostRev,cur)+') have no cost price recorded, so cost of goods is understated and profit is overstated.</p>':'')
      + '<table><thead><tr><th>Description</th><th class="right">Amount</th></tr></thead><tbody>'
      + '<tr><td>Total Sales Revenue</td><td class="right bold green">'+Utils.cur(totalSales,cur)+'</td></tr>'
      + '<tr><td>Less: Cost of Goods Sold</td><td class="right red">('+Utils.cur(totalCOGS,cur)+')</td></tr>'
      + '<tr class="total-row"><td>Gross Profit</td><td class="right green">'+Utils.cur(grossProfit,cur)+'</td></tr>'
      + '<tr><td>Less: Expenses</td><td class="right red">('+Utils.cur(manualExp,cur)+')</td></tr>'
      + (F.salary>0?'<tr><td>Less: Salaries Paid</td><td class="right red">'+(Finance._can('view_salaries')?'('+Utils.cur(F.salary,cur)+')':'— — —')+'</td></tr>':'')
      + (allocTot>0?'<tr><td>Less: Allocated Fixed Costs</td><td class="right" style="color:#b45309">('+Utils.cur(allocTot,cur)+')</td></tr>':'')
      + '<tr class="total-row"><td class="bold">NET PROFIT</td><td class="right bold '+(netProfit>=0?'green':'red')+'">'+Utils.cur(netProfit,cur)+'</td></tr>'
      + '</tbody></table>'
      + '<h2>Cash Available Now</h2>'
      + '<p style="font-size:11px;color:#666;margin:4px 0">'+(cash.tracked?'All money in and out since '+Utils.date(DB.cashStart()):'Estimate from everything recorded')+', whatever the period above.</p>'
      + '<table><thead><tr><th>Description</th><th class="right">Amount</th></tr></thead><tbody>'
      + '<tr><td>Paid at the time of sale</td><td class="right green">'+Utils.cur(cash.fromSales,cur)+'</td></tr>'
      + (cash.collected>0?'<tr><td>Debt collections</td><td class="right green">'+Utils.cur(cash.collected,cur)+'</td></tr>':'')
      + '<tr><td>Less: Expenses Paid</td><td class="right red">('+Utils.cur(cash.expenses,cur)+')</td></tr>'
      + (cash.salary>0?'<tr><td>Less: Salary Paid</td><td class="right red">('+(Finance._can('view_salaries')?Utils.cur(cash.salary,cur):'— — —')+')</td></tr>':'')
      + (cash.supplier>0?'<tr><td>Less: Supplier Payments</td><td class="right red">('+Utils.cur(cash.supplier,cur)+')</td></tr>':'')
      + (Math.abs(cash.other)>=0.01?'<tr><td>Opening balances, owner money &amp; adjustments</td><td class="right">'+Utils.cur(cash.other,cur)+'</td></tr>':'')
      + '<tr class="total-row"><td class="bold">Cash Available</td><td class="right bold blue">'+Utils.cur(cash.balance,cur)+'</td></tr>'
      + '</tbody></table>'
      + '<div class="sig-line">'
      + '<div class="sig">Prepared by: _________________________&nbsp;&nbsp;Date: ___________</div>'
      + '<div class="sig">Approved by: _________________________&nbsp;&nbsp;Date: ___________</div>'
      + '</div>'
      + '<div style="text-align:center;font-size:10px;color:#888;margin-top:20px;border-top:1px solid #ddd;padding-top:10px">SmartStock Pro · '+Utils.esc(bizName)+' · '+now.toLocaleDateString()+'</div>'
      + '</body></html>';

    if (typeof Sales !== 'undefined' && Sales._printHtml) {
      Sales._printHtml(html, 'finance-print-frame');
    } else {
      var f = document.createElement('iframe');
      f.style.cssText = 'position:fixed;top:-9999px;left:-9999px;width:1px;height:1px;border:none';
      document.body.appendChild(f);
      f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close();
      setTimeout(function(){ try{f.contentWindow.print();}catch(e){ window.open('data:text/html;charset=utf-8,'+encodeURIComponent(html),'_blank'); } }, 600);
    }
  },
};
