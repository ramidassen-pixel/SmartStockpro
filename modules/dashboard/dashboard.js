/* === dashboard.js === */
var Dashboard = {

  render: function() {
    var pg = Utils.get('pg-dashboard');
    if (!pg) return;

    var s         = DB.stats();
    var settings  = DB.getSettings();
    var cur       = settings.currency || '$';
    var user      = Auth.currentUser || {};
    var role      = (user.role || 'owner').toLowerCase();
    var sales     = DB.getSales();
    var products  = DB.getProducts().filter(function(p){ return p.status !== 'inactive'; });
    var suppliers = DB.getSuppliers();
    var today     = Utils.today();
    var month     = today.slice(0, 7);
    var now       = new Date();
    var hour      = now.getHours();
    var dow       = now.getDay(); // 0=Sun

    // ── Role visibility ───────────────────────────────────────────────────
    // Follows the owner's Access screen: money needs View Reports or View Financial Data,
    // profit figures need See Cost Prices & Profit
    var _perm = function(k){ return typeof Perms === 'undefined' || !Auth.currentUser || Perms.can(k); };
    var canSeeMoney = _perm('view_financial') || _perm('view_reports');
    var noProfit = !_perm('view_cost_profit');
    var mask = '— — —';
    function showMoney(val) { return canSeeMoney ? Utils.cur(val, cur) : mask; }
    // Privacy lock — hides every profit figure on the Dashboard: the Today's profit card, the
    // "Today and this month" table and margins, the 7-day sales card and Top products today.
    // Without See Cost Prices & Profit the figures stay hidden and can't be shown.
    var locked = noProfit || (typeof Privacy !== 'undefined' && Privacy.masked());
    function privMoney(val) { return locked ? cur + '••••' : showMoney(val); }
    var eyeBtn = (typeof Privacy !== 'undefined' && !noProfit)
      ? '<button class="pv-toggle'+(locked?'':' pv-on')+'" onclick="Privacy.toggle()" title="'+(locked?'Show figures':'Hide figures')+'" aria-label="'+(locked?'Show today\'s figures':'Hide today\'s figures')+'" aria-pressed="'+(!locked)+'">'
        + Icons.svg(locked?'eye-off':'eye',20) + '<span>'+(locked?'Show':'Hide')+'</span></button>'
      : '';

    // ── Read toggles from settings ────────────────────────────────────────
    // allocEnabled: default ON  (false only when explicitly set false)
    // cogsEnabled:  default ON
    var allocEnabled = settings.allocEnabled !== false;
    var cogsEnabled  = settings.cogsEnabled  !== false;

    // ── TODAY calculations ─────────────────────────────────────────────────
    var allExpenses  = DB.getExpenses();
    var allPayroll   = DB.getPayroll();

    var todaySales   = sales.filter(function(s){ return s.date === today; });
    var todayRev     = todaySales.reduce(function(a,s){ return a+(parseFloat(s.total)||0); }, 0);
    var todayManExp  = allExpenses.filter(function(e){ return e.date===today; })
                        .reduce(function(a,e){ return a+(parseFloat(e.amount)||0); }, 0);

    // COGS today — only if cogsEnabled
    var rawTodayCOGS = todaySales.reduce(function(a,s){
      return a+(s.items||[]).reduce(function(b,i){ return b+(parseFloat(i.cost)||0)*(parseInt(i.qty)||1); },0);
    }, 0);
    var todayCOGS = cogsEnabled ? rawTodayCOGS : 0;

    // Allocated today — Mon–Sat only, only if allocEnabled
    var rawAllocDay = s.allocatedDaily || 0;
    var todayAlloc  = (allocEnabled && dow !== 0) ? rawAllocDay : 0;

    // Gross Profit today = Sales − COGS
    var todayGross = todayRev - todayCOGS;
    // Net Profit today = Gross − ManExp − Alloc
    var todayNet   = todayGross - todayManExp - todayAlloc;

    // ── THIS MONTH calculations ────────────────────────────────────────────
    var monthSales   = sales.filter(function(s){ return s.date && s.date.startsWith(month); });
    var monthRev     = monthSales.reduce(function(a,s){ return a+(parseFloat(s.total)||0); }, 0);
    var rawMonthCOGS = monthSales.reduce(function(a,s){
      return a+(s.items||[]).reduce(function(b,i){ return b+(parseFloat(i.cost)||0)*(parseInt(i.qty)||1); },0);
    }, 0);
    var monthCOGS    = cogsEnabled ? rawMonthCOGS : 0;
    var monthManExp  = allExpenses.filter(function(e){ return e.date && e.date.startsWith(month); })
                        .reduce(function(a,e){ return a+(parseFloat(e.amount)||0); }, 0);

    // Working days Mon–Sat so far this month
    var workDays = 0;
    var d = new Date(now.getFullYear(), now.getMonth(), 1);
    while (d <= now) { if (d.getDay() !== 0) workDays++; d.setDate(d.getDate()+1); }
    var monthAlloc = (allocEnabled) ? rawAllocDay * workDays : 0;

    var monthGross = monthRev - monthCOGS;
    var monthNet   = monthGross - monthManExp - monthAlloc;
    var monthGrossMargin = monthRev > 0 ? ((monthGross/monthRev)*100).toFixed(1) : '0.0';
    var monthNetMargin   = monthRev > 0 ? ((monthNet/monthRev)*100).toFixed(1)   : '0.0';
    var todayGrossMargin = todayRev  > 0 ? ((todayGross/todayRev)*100).toFixed(1) : '0.0';
    var todayNetMargin   = todayRev  > 0 ? ((todayNet/todayRev)*100).toFixed(1)   : '0.0';

    // ── Yesterday comparison ──────────────────────────────────────────────
    var yest      = new Date(now); yest.setDate(yest.getDate()-1);
    var yestStr   = yest.toISOString().slice(0,10);
    var yestDow   = yest.getDay();
    var yestSales = sales.filter(function(s){ return s.date===yestStr; });
    var yestRev   = yestSales.reduce(function(a,s){ return a+(parseFloat(s.total)||0); },0);
    var yestCOGS  = cogsEnabled ? yestSales.reduce(function(a,s){
      return a+(s.items||[]).reduce(function(b,i){ return b+(parseFloat(i.cost)||0)*(parseInt(i.qty)||1); },0);
    }, 0) : 0;
    var yestManExp = allExpenses.filter(function(e){ return e.date===yestStr; })
                      .reduce(function(a,e){ return a+(parseFloat(e.amount)||0); },0);
    var yestAlloc  = (allocEnabled && yestDow !== 0) ? rawAllocDay : 0;
    var yestNet    = (yestRev-yestCOGS) - yestManExp - yestAlloc;
    var netDiff    = todayNet - yestNet;

    var compHtml = '';
    if (canSeeMoney) {
      if      (Math.abs(netDiff) < 0.01) compHtml = '<span style="color:var(--t2)">Same as yesterday</span>';
      else if (netDiff > 0)              compHtml = '<span style="color:var(--ok)">↑ '+privMoney(netDiff)+' more than yesterday</span>';
      else                               compHtml = '<span style="color:var(--er)">↓ '+privMoney(Math.abs(netDiff))+' less than yesterday</span>';
    }

    // ── Outstanding debt ──────────────────────────────────────────────────
    var debtSales = sales.filter(function(s){ return s.status!=='Paid'; });
    var totalDebt = debtSales.reduce(function(a,s){ return a+(parseFloat(s.balance)||0); },0);

    // ── Low stock ─────────────────────────────────────────────────────────
    var lowStockCount = s.lowStock.length + s.outStock.length;
    var lowPulse = lowStockCount > 0
      ? '<span style="display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--er);margin-left:6px;animation:pulse 1.5s ease-in-out infinite"></span>'
      : '';

    // ════════════════════════════════════════════════════════════════════
    // AREA 1 — GREETING (a light header, no card)
    // ════════════════════════════════════════════════════════════════════
    var greet       = hour<12?'Good morning':hour<17?'Good afternoon':'Good evening';
    var displayName = user.name ? user.name.split(' ')[0] : (user.username||'');
    var fullDate    = now.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'});

    var greetHtml = '<header class="dh">'
      + '<div style="min-width:0">'
      +   '<h1 class="dh-hi">'+greet+(displayName?', '+Utils.esc(displayName):'')+'</h1>'
      +   '<div class="dh-sub">'+fullDate+'</div>'
      + '</div>'
      + '<div class="dh-ico" aria-hidden="true">'+Icons.svg(hour<12?'sunrise':hour<17?'sun-high':'moon',22)+'</div>'
      + '</header>';

    // ════════════════════════════════════════════════════════════════════
    // AREA 2 — TODAY'S PROFIT: the sum itself
    //   Sales − Cost of goods − Expenses − Allocated = Profit
    //   The bar shows where today's sales money went.
    // ════════════════════════════════════════════════════════════════════

    // On/off switch for COGS and Allocated (a real button: keyboard + screen reader)
    function sw(fnName, isOn, what) {
      return '<button type="button" class="dp-sw'+(isOn?' on':'')+'" role="switch" aria-checked="'+isOn+'"'
        + ' aria-label="Count '+what+' in profit" title="'+(isOn?'Counted in profit. Tap to stop counting':'Not counted. Tap to count it')+'"'
        + ' onclick="Dashboard.'+fnName+'()"><span></span></button>';
    }
    function row(sw_, color, label, sub, amount, off) {
      return '<div class="dp-row'+(off?' off':'')+'">'
        + '<span class="dp-key" style="background:'+color+'"></span>'
        + '<div class="dp-lbl">'+label+(sub?'<small>'+sub+'</small>':'')+'</div>'
        + (sw_||'<span></span>')
        + '<span class="dp-amt">'+amount+'</span>'
        + '</div>';
    }

    var heroHtml;
    if (canSeeMoney) {
      var outTotal = todayCOGS + todayManExp + todayAlloc;
      var base     = Math.max(todayRev, outTotal);
      function seg(v, c, name) {
        if (base <= 0 || v <= 0) return '';
        return '<span class="dp-seg" style="--w:'+(v/base*100).toFixed(2)+'%;background:'+c+'" title="'+name+'"></span>';
      }
      var bar = locked || base <= 0
        ? '<div class="dp-bar" aria-hidden="true"></div>'
        : '<div class="dp-bar" role="img" aria-label="Of today\'s sales: '
            + (cogsEnabled?'cost of goods '+Utils.cur(todayCOGS,cur)+', ':'')
            + 'expenses '+Utils.cur(todayManExp,cur)+', '
            + (allocEnabled?'allocated '+Utils.cur(todayAlloc,cur)+', ':'')
            + (todayNet>=0?'profit '+Utils.cur(todayNet,cur):'a loss of '+Utils.cur(-todayNet,cur))+'">'
            + seg(todayCOGS,'var(--wa)','Cost of goods') + seg(todayManExp,'var(--er)','Expenses')
            + seg(todayAlloc,'var(--in)','Allocated') + seg(todayNet,'var(--ok)','Profit')
          + '</div>';

      var allocSub = !allocEnabled ? 'Not counted' : (dow===0 ? 'Not charged on Sundays' : privMoney(rawAllocDay)+' a day, Mon–Sat');
      var minus = function(v) { return v > 0 ? '−'+privMoney(v) : privMoney(0); };

      heroHtml = '<section class="dp'+(todayNet<0?' loss':'')+'" aria-label="Today\'s profit">'
        + '<div class="dp-top"><h2 class="dp-title"><span class="dp-key" style="background:'+(todayNet<0?'var(--er)':'var(--ok)')+'"></span>Today\'s profit</h2>' + eyeBtn + '</div>'
        + '<div class="dp-fig">'+privMoney(todayNet)+'</div>'
        + (compHtml?'<div class="dp-cmp">'+compHtml+'</div>':'')
        + bar
        + '<div class="dp-rows">'
        +   row('', 'transparent', 'Sales', todaySales.length+' sale'+(todaySales.length!==1?'s':''), privMoney(todayRev))
        +   row(sw('toggleCOGS',cogsEnabled,'cost of goods'), 'var(--wa)', 'Cost of goods', cogsEnabled?'':'Not counted', cogsEnabled?minus(todayCOGS):'—', !cogsEnabled)
        +   row('', 'var(--er)', 'Expenses', '', minus(todayManExp))
        +   row(sw('toggleAlloc',allocEnabled,'allocated expenses'), 'var(--in)', 'Allocated', allocSub, allocEnabled?minus(todayAlloc):'—', !allocEnabled)
        + '</div>'
        + '</section>';
    } else {
      // Staff without money access: what they did today, no amounts
      var unitsToday = todaySales.reduce(function(a,s){ return a+(s.items||[]).reduce(function(b,i){ return b+(parseInt(i.qty)||1); },0); },0);
      heroHtml = '<section class="dp" aria-label="Today">'
        + '<div class="dp-top"><h2 class="dp-title">Today</h2></div>'
        + '<div class="dp-fig" style="color:var(--t1)">'+todaySales.length+' sale'+(todaySales.length!==1?'s':'')+'</div>'
        + '<div class="dp-cmp" style="color:var(--t2)">'+unitsToday+' item'+(unitsToday!==1?'s':'')+' sold</div>'
        + '</section>';
    }

    // ════════════════════════════════════════════════════════════════════
    // AREA 4 — DETAIL BREAKDOWN CARD (always visible)
    // ════════════════════════════════════════════════════════════════════

    // Row builder helpers
    function dRow(label, todayVal, monthVal, tc, mc, subLabel) {
      return '<div style="display:grid;grid-template-columns:1fr auto auto;gap:6px;align-items:'+(subLabel?'flex-start':'center')+';padding:8px 0;border-bottom:1px solid var(--bd)">'
        + '<div><div style="font-size:12px;color:var(--t2)">'+label+'</div>'+(subLabel?'<div style="font-size:10px;color:var(--t3);margin-top:2px">'+subLabel+'</div>':'')+'</div>'
        + '<span style="font-size:13px;font-weight:700;color:'+tc+';font-family:var(--fm);text-align:right;white-space:nowrap">'+todayVal+'</span>'
        + '<span style="font-size:13px;font-weight:700;color:'+mc+';font-family:var(--fm);text-align:right;white-space:nowrap;min-width:82px">'+monthVal+'</span>'
        + '</div>';
    }
    function dBigRow(label, todayVal, monthVal, tc, mc) {
      return '<div style="display:grid;grid-template-columns:1fr auto auto;gap:6px;align-items:center;padding:10px 0;border-top:2px solid var(--bd2);margin-top:3px">'
        + '<span style="font-size:13px;font-weight:800;color:var(--t1)">'+label+'</span>'
        + '<span style="font-size:16px;font-weight:900;color:'+tc+';font-family:var(--fm);text-align:right;white-space:nowrap">'+todayVal+'</span>'
        + '<span style="font-size:16px;font-weight:900;color:'+mc+';font-family:var(--fm);text-align:right;white-space:nowrap;min-width:82px">'+monthVal+'</span>'
        + '</div>';
    }

    var allocSubLabel = !allocEnabled
      ? 'Switched off, not counted'
      : (dow===0
          ? 'Sunday — not charged today'
          : 'Mon–Sat · '+privMoney(rawAllocDay)+'/day ×'+workDays+' days');

    var cogsSubLabel = !cogsEnabled ? 'Switched off, not counted' : '';

    var tGrossC  = todayGross>=0?'var(--ok)':'var(--er)';
    var mGrossC  = monthGross>=0?'var(--ok)':'var(--er)';
    var tNetC    = todayNet>=0?'var(--ok)':'var(--er)';
    var mNetC    = monthNet>=0?'var(--ok)':'var(--er)';

    var detailHtml = canSeeMoney ? ''
      + '<div style="background:var(--bg2);border:1px solid var(--bd2);border-radius:var(--r14);padding:14px 14px 10px;margin:0 14px 14px">'

      // Header: title + column labels
      + '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid var(--bd)">'
      + '<div style="font-size:14px;font-weight:700;color:var(--t1)">Today and this month</div>'
      + '<div style="display:flex;gap:0">'
      + '<div style="font-size:11px;font-weight:700;color:var(--t2);text-align:right;min-width:72px">Today</div>'
      + '<div style="font-size:11px;font-weight:700;color:var(--t2);text-align:right;min-width:82px">This month</div>'
      + '</div>'
      + '</div>'

      // Gross Sales row
      + dRow('Gross Sales', privMoney(todayRev), privMoney(monthRev), 'var(--g)', 'var(--g)')

      // COGS row — dims when OFF
      + dRow(
          'Cost of Goods (COGS)',
          cogsEnabled ? privMoney(todayCOGS) : '<span style="color:var(--t3);font-style:italic">OFF</span>',
          cogsEnabled ? privMoney(monthCOGS) : '<span style="color:var(--t3);font-style:italic">OFF</span>',
          'var(--wa)', 'var(--wa)',
          cogsSubLabel
        )

      // Gross Profit bold row
      + dBigRow('Gross profit', privMoney(todayGross), privMoney(monthGross), tGrossC, mGrossC)

      // Manual Expenses
      + dRow('Manual Expenses', privMoney(todayManExp), privMoney(monthManExp), 'var(--er)', 'var(--er)')

      // Allocated Expenses — dims when OFF
      + dRow(
          'Allocated Expenses',
          allocEnabled ? privMoney(todayAlloc) : '<span style="color:var(--t3);font-style:italic">OFF</span>',
          allocEnabled ? privMoney(monthAlloc) : '<span style="color:var(--t3);font-style:italic">OFF</span>',
          'var(--wa)', 'var(--wa)',
          allocSubLabel
        )

      // NET PROFIT bold row
      + dBigRow('Net profit', privMoney(todayNet), privMoney(monthNet), tNetC, mNetC)

      // Margin row
      + '<div style="display:flex;justify-content:flex-end;gap:18px;margin-top:8px;padding-top:6px;border-top:1px solid var(--bd)">'
      + '<div style="text-align:right">'
      + '<div style="font-size:11px;color:var(--t2);margin-bottom:2px">Margin today</div>'
      + '<div style="font-size:12px;font-weight:800;color:'+tNetC+'">'+(locked?'••':todayNetMargin)+'%</div>'
      + '</div>'
      + '<div style="text-align:right">'
      + '<div style="font-size:11px;color:var(--t2);margin-bottom:2px">Margin this month</div>'
      + '<div style="font-size:12px;font-weight:800;color:'+mNetC+'">'+(locked?'••':monthNetMargin)+'%</div>'
      + '</div>'
      + '</div>'

      + '</div>' : '';

    // ════════════════════════════════════════════════════════════════════
    // AREA 5 — RECENT SALES
    // ════════════════════════════════════════════════════════════════════
    function timeAgo(dateStr) {
      if (!dateStr) return '';
      var diff = Math.floor((now - new Date(dateStr)) / 60000);
      if (diff < 1)   return 'Just now';
      if (diff < 60)  return diff+' min ago';
      var h = Math.floor(diff/60);
      if (h < 24)     return h+' hr ago';
      if (h < 48)     return 'Yesterday';
      return Math.floor(h/24)+' days ago';
    }

    var recentRows = sales.slice(0,10).map(function(sale) {
      var items = (sale.items||[]).map(function(i){ return i.name; }).join(', ');
      if (items.length>40) items=items.slice(0,38)+'…';
      var bc = sale.status==='Paid'?'var(--ok)':sale.status==='Partial'?'var(--wa)':'var(--er)';
      return '<div class="list-item" onclick="Sales.viewInvoice(\''+sale.id+'\')">'
        + '<div class="list-icon" style="background:var(--gb);color:var(--g)">'+Icons.svg('receipt',19)+'</div>'
        + '<div class="list-info">'
        + '<div class="list-name">'+Utils.esc(sale.customer||'Walk-in')+'</div>'
        + '<div class="list-meta" style="font-family:var(--fm)">'+Utils.esc(Sales.no(sale))+'</div>'
        + (items?'<div class="list-meta" style="font-size:10px;color:var(--t3)">'+Utils.esc(items)+'</div>':'')
        + '</div>'
        + '<div class="list-right">'
        + '<div class="list-val" style="font-size:14px">'+showMoney(sale.total)+'</div>'
        + '<span style="padding:2px 8px;border-radius:99px;font-size:9px;font-weight:800;background:'+bc+'18;border:1px solid '+bc+'40;color:'+bc+'">'+(sale.status||'PAID').toUpperCase()+'</span>'
        + '<div style="font-size:10px;color:var(--t3);margin-top:2px">'+timeAgo(sale.date)+'</div>'
        + '</div></div>';
    }).join('');

    var recentHtml = '<div class="sec">'
      + '<div class="sec-title">Recent Sales <span class="sec-link" onclick="Router.go(\'sales\')">View All →</span></div>'
      + (sales.length>0 ? '<div class="card">'+recentRows+'</div>'
        : '<div class="empty"><div class="empty-icon" style="color:var(--t3);display:flex;justify-content:center">'+Icons.svg('receipt',34)+'</div><div class="empty-title">No sales yet</div><div class="empty-sub">Tap "+ New Sale" to get started</div></div>')
      + '</div>';

    // ════════════════════════════════════════════════════════════════════
    // AREA 6 — LOW STOCK ALERTS
    // ════════════════════════════════════════════════════════════════════
    var alertsHtml = '';
    var allAlerts = s.outStock.concat(s.lowStock);
    if (allAlerts.length > 0) {
      var alertRows = allAlerts.slice(0,6).map(function(p) {
        var isOut  = p.qty===0, isCrit = p.qty<=1;
        var label  = isOut?'OUT':isCrit?'CRITICAL':'LOW';
        var lc = isOut||isCrit?'var(--er)':'var(--wa)';
        var lb = isOut||isCrit?'var(--erb)':'var(--wab)';
        var pct = Math.min(100,Math.max(2,Math.round((p.qty/Math.max(p.lowLevel||5,1))*100)));
        return '<div class="list-item" onclick="Router.go(\'products\')">'
          + '<div class="list-icon" style="background:'+lb+';color:'+lc+'">'+Icons.svg(isOut?'box':'alert-triangle',19)+'</div>'
          + '<div class="list-info"><div class="list-name">'+Utils.esc(p.name)+'</div>'
          + '<div class="list-meta">Qty: <strong>'+p.qty+'</strong> · Min: '+(p.lowLevel||5)+'</div>'
          + '<div style="margin-top:5px"><div class="progress"><div class="progress-fill" style="width:'+pct+'%;background:'+lc+'"></div></div></div>'
          + '</div>'
          + '<div class="list-right"><span style="padding:2px 8px;border-radius:99px;font-size:9px;font-weight:800;background:'+lb+';border:1px solid '+lc+'40;color:'+lc+'">'+label+'</span></div>'
          + '</div>';
      }).join('');
      alertsHtml = '<div class="sec">'
        + '<div class="sec-title"><span class="sec-ico" style="color:var(--er)">'+Icons.svg('alert-triangle',17)+'</span>Low Stock Alert '
        + '<span style="background:var(--er);color:#fff;font-size:9px;font-weight:800;padding:1px 7px;border-radius:99px;margin-left:4px">'+allAlerts.length+'</span>'
        + '<span class="sec-link" onclick="Router.go(\'products\')">View All</span></div>'
        + '<div class="card">'+alertRows+'</div>'
        + '<div style="padding:10px 14px 0"><button class="btn-ghost" style="width:100%;font-size:12px" onclick="Router.go(\'products\')"><span style="display:inline-flex;vertical-align:-3px;margin-right:6px">'+Icons.svg('package',16)+'</span>View All Stock</button></div>'
        + '</div>';
    }

    // ════════════════════════════════════════════════════════════════════
    // AREA 7 — TOP PRODUCTS TODAY
    // ════════════════════════════════════════════════════════════════════
    var prodMap = {};
    todaySales.forEach(function(sale) {
      (sale.items||[]).forEach(function(item) {
        if (!prodMap[item.name]) prodMap[item.name]={qty:0,rev:0};
        prodMap[item.name].qty += parseInt(item.qty)||1;
        prodMap[item.name].rev += (parseFloat(item.price)||0)*(parseInt(item.qty)||1);
      });
    });
    var topProds = Object.keys(prodMap).map(function(n){ return {name:n,qty:prodMap[n].qty,rev:prodMap[n].rev}; })
      .sort(function(a,b){ return b.qty-a.qty; }).slice(0,5);

    var topProdsHtml = '<div class="sec"><div class="sec-title"><span class="sec-ico">'+Icons.svg('trophy',17)+'</span>Top Products Today</div>'
      + (topProds.length>0 ? '<div class="card card-body">'
          + topProds.map(function(p,i) {
              var rk='<span class="rank r'+(i+1)+'">'+(i+1)+'</span>';
              return '<div style="display:flex;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid var(--bd)">'
                + rk
                + '<div style="flex:1;min-width:0"><div style="font-size:13px;font-weight:600;color:var(--t1);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">'+Utils.esc(p.name)+'</div>'
                + '<div style="font-size:11px;color:var(--t2);font-family:var(--fm)">'+p.qty+' units sold</div></div>'
                + '<div style="text-align:right;flex-shrink:0"><div style="font-size:13px;font-weight:700;color:var(--g)">'+privMoney(p.rev)+'</div></div>'
                + '</div>';
            }).join('')+'</div>'
        : '<div class="empty" style="padding:20px"><div class="empty-icon" style="color:var(--t3);display:flex;justify-content:center">'+Icons.svg('package',30)+'</div><div class="empty-title" style="font-size:13px">No sales today yet</div></div>')
      + '</div>';

    // ════════════════════════════════════════════════════════════════════
    // AREA 8 — SUPPLIER PAYMENTS
    // ════════════════════════════════════════════════════════════════════
    var suppHtml = '';
    if (canSeeMoney) {
      var suppDebt = suppliers.filter(function(sup){ return (parseFloat(sup.balance)||0)>0; });
      var sevenStr = new Date(now.getTime()+7*86400000).toISOString().slice(0,10);
      if (suppDebt.length>0) {
        var suppRows = suppDebt.slice(0,5).map(function(sup) {
          var bal=parseFloat(sup.balance)||0, due=sup.dueDate||'';
          var st,sc,sb;
          if (due&&due<today)         {st='OVERDUE'; sc='var(--er)';sb='var(--erb)';}
          else if (due&&due<=sevenStr){st='DUE SOON';sc='var(--wa)';sb='var(--wab)';}
          else                        {st='PENDING'; sc='var(--in)';sb='var(--inb)';}
          return '<div class="list-item">'
            +'<div class="list-icon" style="background:var(--wab);color:var(--wa)">'+Icons.svg('building-warehouse',19)+'</div>'
            +'<div class="list-info"><div class="list-name">'+Utils.esc(sup.name)+'</div>'
            +'<div class="list-meta">'+(due?'Due: '+Utils.date(due):'No due date')+'</div></div>'
            +'<div class="list-right"><div class="list-val" style="color:var(--wa)">'+Utils.cur(bal,cur)+'</div>'
            +'<span style="padding:2px 8px;border-radius:99px;font-size:9px;font-weight:800;background:'+sb+';border:1px solid '+sc+'40;color:'+sc+'">'+st+'</span>'
            +'</div></div>';
        }).join('');
        suppHtml = '<div class="sec"><div class="sec-title"><span class="sec-ico">'+Icons.svg('building-warehouse',17)+'</span>Supplier Payments Due <span class="sec-link" onclick="Router.go(\'suppliers\')">View All →</span></div>'
          + '<div class="card">'+suppRows+'</div></div>';
      } else {
        suppHtml = '<div class="sec"><div class="sec-title"><span class="sec-ico">'+Icons.svg('building-warehouse',17)+'</span>Supplier Payments</div>'
          + '<div style="padding:12px 14px;background:var(--okb);border:1px solid var(--okbd);border-radius:var(--r10);text-align:center;font-size:13px;font-weight:600;color:var(--ok)">✓ All suppliers paid</div></div>';
      }
    }

    // ════════════════════════════════════════════════════════════════════
    // AREA 9 — QUICK ACTIONS
    // ════════════════════════════════════════════════════════════════════
    var qaHtml = '<div class="sec"><div class="sec-title">Quick Actions</div>'
      + '<div class="qa-grid" style="grid-template-columns:repeat(3,1fr)">'
      + '<div class="qa-btn" onclick="Sales.openNewSale()"><div class="qa-icon" style="background:var(--okb);color:var(--ok)">'+Icons.svg('cash',22)+'</div><div class="qa-label">New Sale</div></div>'
      + '<div class="qa-btn" onclick="Products.openAddModal()"><div class="qa-icon" style="background:var(--gb);color:var(--g)">'+Icons.svg('package',22)+'</div><div class="qa-label">Add Stock</div></div>'
      + '<div class="qa-btn" onclick="Expenses.openAddModal()"><div class="qa-icon" style="background:var(--erb);color:var(--er)">'+Icons.svg('wallet',22)+'</div><div class="qa-label">Add Expense</div></div>'
      + '<div class="qa-btn" onclick="Router.go(\'suppliers\')"><div class="qa-icon" style="background:var(--wab);color:var(--wa)">'+Icons.svg('truck',22)+'</div><div class="qa-label">Suppliers</div></div>'
      + '<div class="qa-btn" onclick="Router.go(\'reports\')"><div class="qa-icon" style="background:var(--inb);color:var(--in)">'+Icons.svg('report-analytics',22)+'</div><div class="qa-label">Reports</div></div>'
      + '<div class="qa-btn" onclick="Router.go(\'ai\')"><div class="qa-icon" style="background:var(--gb);color:var(--g)">'+Icons.svg('robot',22)+'</div><div class="qa-label">AI Assistant</div></div>'
      + '</div></div>';

    // ════════════════════════════════════════════════════════════════════
    // AREA 10 — DAILY SUMMARY STRIP
    // ════════════════════════════════════════════════════════════════════
    var stripHtml = canSeeMoney
      ? '<div class="sec"><button class="btn-ghost" style="width:100%;font-size:13px" onclick="Dashboard.printDailyReport()"><span style="display:inline-flex;vertical-align:-3px;margin-right:6px">'+Icons.svg('printer',16)+'</span>Print today\'s report</button></div>'
      : '';

    // ════════════════════════════════════════════════════════════════════
    // AREA 11 — SALES TREND CHART (week / month / quarter / year)
    // ════════════════════════════════════════════════════════════════════
    Dashboard._trendMoney = canSeeMoney && !locked;
    var trendHtml = Dashboard._trend();

    // Smooth loading: first sync on a new device → placeholders instead of $0.00
    if (!sales.length && DB._syncing) {
      pg.innerHTML = Dashboard._skeleton();
      return;
    }

    // ── ASSEMBLE ──────────────────────────────────────────────────────────
    // Phone: one column. Desktop (≥1024px, desktop.css): main column + side column.
    pg.innerHTML = '<div style="padding-top:6px">'
      + greetHtml
      + '<div class="dash-grid">'
      +   '<div class="dash-main">' + heroHtml + trendHtml + detailHtml + recentHtml + qaHtml + '</div>'
      +   '<div class="dash-side">' + alertsHtml + topProdsHtml + suppHtml + weekChart() + stripHtml + '</div>'
      + '</div>'
      + '</div>';

    Dashboard.animateCountUp();
  },

  // ── SALES CHART PERIOD ────────────────────────────────────────────────────
  // The choice is remembered on this device
  _trend: function() {
    return Charts.salesTrend(DB.getSales(), DB.getSettings().currency || '$', Dashboard._trendMoney, Utils.storage.get('ssp_trend_period') || 'week');
  },
  setTrend: function(period) {
    Utils.storage.set('ssp_trend_period', period);
    var card = Utils.get('dash-trend');
    if (!card) return;
    card.outerHTML = Dashboard._trend(); // only the chart, so the page doesn't jump
    var btn = document.querySelector('#dash-trend [data-period="' + period + '"]');
    if (btn) btn.focus({ preventScroll: true });
  },

  // Tap a bar to read its amount; tap it again to clear
  pickTrend: function(bar) {
    var read = document.querySelector('#dash-trend .trend-read');
    if (!read) return;
    var on = bar.getAttribute('aria-pressed') !== 'true';
    document.querySelectorAll('#dash-trend .trend-pick').forEach(function(g) { g.setAttribute('aria-pressed', String(on && g === bar)); });
    read.textContent = on ? bar.getAttribute('data-tip') : Charts.trendHint;
    read.classList.toggle('on', on);
  },

  // Re-draw when the window crosses the phone/desktop width (chart size + layout)
  _watchResize: (function() {
    var narrow = (window.innerWidth || 1024) < 640, t;
    window.addEventListener('resize', function() {
      clearTimeout(t);
      t = setTimeout(function() {
        var n = window.innerWidth < 640;
        if (n !== narrow) { narrow = n; if (typeof Router !== 'undefined' && Router.current === 'dashboard') Dashboard.render(); }
      }, 250);
    });
    return true;
  })(),

  // Shimmer placeholders shown while the first cloud sync is running
  _skeleton: function() {
    function block(h, extra) { return '<div class="skel" style="height:' + h + 'px;' + (extra || '') + '"></div>'; }
    return '<div style="padding:6px 14px 20px" aria-busy="true" aria-label="Loading your business data">'
      + '<div class="dash-greet-row">' + block(96, 'margin-bottom:14px') + block(96, 'margin-bottom:14px') + '</div>'
      + '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin-bottom:14px">'
      + block(104) + block(104) + block(104) + block(104) + '</div>'
      + block(230, 'margin-bottom:14px')
      + block(180)
      + '</div>';
  },

  // ── TOGGLE: Allocated Expenses ON / OFF ───────────────────────────────────
  toggleAlloc: function() {
    var on = DB.getSettings().allocEnabled !== false;
    DB.saveSettings({ allocEnabled: !on });
    Toast.show(!on ? '📅 Allocated expenses ON' : '📅 Allocated expenses OFF', !on ? 'ok' : 'warn');
    Dashboard.render();
  },

  // ── TOGGLE: Cost of Goods (COGS) ON / OFF ────────────────────────────────
  toggleCOGS: function() {
    var on = DB.getSettings().cogsEnabled !== false;
    DB.saveSettings({ cogsEnabled: !on });
    Toast.show(!on ? '🏷️ COGS ON — deducted from profit' : '🏷️ COGS OFF — not counted', !on ? 'ok' : 'warn');
    Dashboard.render();
  },

  // ── COUNT-UP ANIMATION ────────────────────────────────────────────────────
  animateCountUp: function() {
    var els = document.querySelectorAll('#pg-dashboard .dp-fig');
    els.forEach(function(el) {
      var text = el.textContent.trim();
      var match = text.match(/[\d,\.]+/);
      if (!match) return;
      var target = parseFloat(match[0].replace(/,/g,''));
      if (isNaN(target)||target===0) return;
      var prefix = text.slice(0,text.indexOf(match[0]));
      var suffix = text.slice(text.indexOf(match[0])+match[0].length);
      var st = null;
      function step(ts) {
        if (!st) st=ts;
        var p = Math.min((ts-st)/900,1);
        var e = 1-Math.pow(1-p,3);
        var v = target*e;
        var f = target>=1000 ? v.toLocaleString('en-US',{minimumFractionDigits:0,maximumFractionDigits:0}) : (target%1!==0?v.toFixed(2):Math.round(v).toString());
        el.textContent = prefix+f+suffix;
        if (p<1) requestAnimationFrame(step); else el.textContent=text;
      }
      requestAnimationFrame(step);
    });
  },

  // ── PRINT DAILY REPORT ────────────────────────────────────────────────────
  printDailyReport: function() {
    Reports.dailyDate = Utils.today();
    Reports.view = 'daily';
    Router.go('reports');
  },
};

// ── ANALYTICS SECTION (real data charts) ─────────────────────────────────
function analyticsSection() {
  var allSales    = DB.getSales();
  var allExpenses = DB.getExpenses();
  var cur         = DB.getSettings().currency || '$';

  // ── 7-day revenue bars
  var weekHtml = Charts.weekBars(allSales, cur);

  // ── Revenue vs Expenses (6 months)
  var revExpHtml = Charts.revenueVsExpenses(allSales, allExpenses, cur);

  // ── Top 5 products
  var topProdHtml = Charts.topProducts(allSales, cur);

  // ── Quick summary numbers for charts
  var today = Utils.today();
  var month = today.slice(0,7);
  var weekAgo = new Date(); weekAgo.setDate(weekAgo.getDate()-7);
  var weekAgoStr = weekAgo.toISOString().slice(0,10);

  var weekTotal = allSales.filter(function(s){ return s.date >= weekAgoStr; })
                          .reduce(function(a,s){ return a+(parseFloat(s.total)||0); }, 0);
  var monthTotal= allSales.filter(function(s){ return s.date&&s.date.startsWith(month); })
                          .reduce(function(a,s){ return a+(parseFloat(s.total)||0); }, 0);

  // Last week for comparison
  var lastWeekStart = new Date(); lastWeekStart.setDate(lastWeekStart.getDate()-14);
  var lastWeekEnd   = new Date(); lastWeekEnd.setDate(lastWeekEnd.getDate()-7);
  var lastWeekStartStr = lastWeekStart.toISOString().slice(0,10);
  var lastWeekEndStr   = lastWeekEnd.toISOString().slice(0,10);
  var lastWeekTotal = allSales.filter(function(s){ return s.date>=lastWeekStartStr && s.date<lastWeekEndStr; })
                              .reduce(function(a,s){ return a+(parseFloat(s.total)||0); }, 0);
  var weekChange = lastWeekTotal > 0 ? Math.round(((weekTotal-lastWeekTotal)/lastWeekTotal)*100) : 0;
  var weekTrend  = weekChange >= 0
    ? '<span style="color:var(--ok);font-size:11px;font-weight:700">▲ '+weekChange+'%</span>'
    : '<span style="color:var(--er);font-size:11px;font-weight:700">▼ '+Math.abs(weekChange)+'%</span>';

  // (the sales chart now lives at the top of the dashboard: Charts.salesTrend)
  return '<div class="sec">'
    // ── REVENUE vs EXPENSES ─────────────────────────────────────────────
    + '<div class="card card-body" style="margin-bottom:12px">'
    + '<div style="margin-bottom:12px"><div class="chart-title"><span class="sec-ico">'+Icons.svg('chart-bar',17)+'</span>Revenue vs Expenses</div>'
    + '<div class="chart-sub">Last 6 months comparison</div>'
    + '</div>'
    + revExpHtml
    + '</div>'

    // ── TOP PRODUCTS ────────────────────────────────────────────────────
    + '<div class="card card-body">'
    + '<div style="margin-bottom:14px"><div class="chart-title"><span class="sec-ico">'+Icons.svg('trophy',17)+'</span>Top Products</div>'
    + '<div class="chart-sub">By revenue — all time</div>'
    + '</div>'
    + topProdHtml
    + '</div>'
    + '</div>';
}

// Keep old weekChart for compatibility
function weekChart() { return analyticsSection(); }
