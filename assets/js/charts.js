/* === charts.js === */
/* SmartStock Pro V5 — Charts (Real Data) */
var Charts = {

  /* ── CSS BAR CHART ────────────────────────────────────────────────────── */
  bar: function(data, labels, color, currency) {
    color    = color    || 'gold';
    currency = currency || '';
    var max  = Math.max.apply(null, data.concat([1]));
    var bars = data.map(function(v, i) {
      var pct  = Math.max(3, Math.round((v/max)*100));
      var disp = '';
      if (v > 0) {
        disp = currency
          ? (currency + (v >= 1000 ? (v/1000).toFixed(1)+'k' : Math.round(v)))
          : Math.round(v);
      }
      return '<div class="bar-col">'
        + '<div style="font-size:9px;color:var(--t3);text-align:center;margin-bottom:2px;min-height:13px;line-height:13px">' + disp + '</div>'
        + '<div class="bar-fill ' + color + '" style="height:' + pct + '%" title="' + labels[i] + ': ' + disp + '"></div>'
        + '<div class="bar-lbl">' + labels[i] + '</div>'
        + '</div>';
    }).join('');
    return '<div class="bar-chart">' + bars + '</div>';
  },

  /* ── 7-DAY REVENUE ────────────────────────────────────────────────────── */
  weekBars: function(sales, cur) {
    var days  = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    var today = new Date();
    var data  = [];
    var lbls  = [];
    for (var i = 6; i >= 0; i--) {
      var d  = new Date(today); d.setDate(d.getDate() - i);
      var ds = d.toISOString().slice(0,10);
      var v  = sales.filter(function(s){ return s.date===ds; })
                    .reduce(function(a,s){ return a+(parseFloat(s.total)||0); }, 0);
      data.push(v);
      lbls.push(days[d.getDay()]);
    }
    return Charts.bar(data, lbls, 'gold', cur||'$');
  },

  /* ── 6-MONTH REVENUE ──────────────────────────────────────────────────── */
  monthBars: function(sales, cur, color) {
    var today = new Date();
    var data = []; var lbls = [];
    for (var i = 5; i >= 0; i--) {
      var d = new Date(today.getFullYear(), today.getMonth()-i, 1);
      var m = d.toISOString().slice(0,7);
      var v = sales.filter(function(s){ return s.date&&s.date.startsWith(m); })
                   .reduce(function(a,s){ return a+(parseFloat(s.total)||0); }, 0);
      data.push(v); lbls.push(d.toLocaleString('default',{month:'short'}));
    }
    return Charts.bar(data, lbls, color||'gold', cur||'$');
  },

  /* ── REVENUE vs EXPENSES side-by-side ────────────────────────────────── */
  revenueVsExpenses: function(sales, expenses, cur) {
    var today = new Date();
    var revData=[]; var expData=[]; var lbls=[];
    for (var i=5; i>=0; i--) {
      var d = new Date(today.getFullYear(), today.getMonth()-i, 1);
      var m = d.toISOString().slice(0,7);
      var rev = sales.filter(function(s){ return s.date&&s.date.startsWith(m); })
                     .reduce(function(a,s){ return a+(parseFloat(s.total)||0); }, 0);
      var exp = expenses.filter(function(e){ return e.date&&e.date.startsWith(m); })
                        .reduce(function(a,e){ return a+(parseFloat(e.amount)||0); }, 0);
      revData.push(rev); expData.push(exp);
      lbls.push(d.toLocaleString('default',{month:'short'}));
    }
    var max = Math.max.apply(null, revData.concat(expData).concat([1]));
    var c   = cur||'$';
    var bars = lbls.map(function(lbl,i){
      var rPct = Math.max(3, Math.round((revData[i]/max)*100));
      var ePct = Math.max(3, Math.round((expData[i]/max)*100));
      return '<div class="bar-col" style="flex:1;min-width:0">'
        + '<div style="display:flex;gap:2px;align-items:flex-end;height:80px;margin-bottom:4px">'
        + '<div style="flex:1;background:var(--ok);border-radius:4px 4px 0 0;height:'+rPct+'%;min-height:3px" title="Rev: '+c+revData[i].toFixed(0)+'"></div>'
        + '<div style="flex:1;background:var(--er);border-radius:4px 4px 0 0;height:'+ePct+'%;min-height:3px" title="Exp: '+c+expData[i].toFixed(0)+'"></div>'
        + '</div><div class="bar-lbl">'+lbl+'</div></div>';
    }).join('');
    return '<div style="display:flex;gap:4px;height:110px;align-items:flex-end">' + bars + '</div>'
      + '<div style="display:flex;gap:16px;justify-content:center;margin-top:8px">'
      + '<div style="display:flex;align-items:center;gap:5px;font-size:10px;color:var(--t2)"><div style="width:10px;height:10px;background:var(--ok);border-radius:2px"></div>Revenue</div>'
      + '<div style="display:flex;align-items:center;gap:5px;font-size:10px;color:var(--t2)"><div style="width:10px;height:10px;background:var(--er);border-radius:2px"></div>Expenses</div>'
      + '</div>';
  },

  /* ── TOP 5 PRODUCTS horizontal progress bars ─────────────────────────── */
  topProducts: function(sales, cur) {
    var prodMap = {};
    sales.forEach(function(s){
      (s.items||[]).forEach(function(item){
        var k = item.name||'Unknown';
        if (!prodMap[k]) prodMap[k] = {rev:0, qty:0};
        prodMap[k].rev += (parseFloat(item.price)||0)*(parseInt(item.qty)||1);
        prodMap[k].qty += parseInt(item.qty)||1;
      });
    });
    var sorted = Object.keys(prodMap).map(function(k){
      return {name:k, rev:prodMap[k].rev, qty:prodMap[k].qty};
    }).sort(function(a,b){ return b.rev-a.rev; }).slice(0,5);

    if (!sorted.length) {
      return '<div style="text-align:center;padding:20px;color:var(--t3);font-size:12px">No sales data yet</div>';
    }
    var maxRev = sorted[0].rev;
    var c = cur||'$';
    return sorted.map(function(p,i){
      var pct  = Math.max(4, Math.round((p.rev/maxRev)*100));
      var disp = p.rev >= 1000 ? c+(p.rev/1000).toFixed(1)+'k' : c+p.rev.toFixed(0);
      return '<div style="margin-bottom:12px">'
        + '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">'
        + '<div style="display:flex;align-items:center;gap:6px">'
        + '<div style="width:18px;height:18px;border-radius:50%;background:var(--gb);display:flex;align-items:center;justify-content:center;font-size:9px;font-weight:800;color:var(--g)">'+(i+1)+'</div>'
        + '<span style="font-size:12px;font-weight:600;color:var(--t1);max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+Utils.esc(p.name)+'</span>'
        + '</div>'
        + '<div style="text-align:right">'
        + '<span style="font-size:13px;font-weight:800;color:var(--g)">'+disp+'</span>'
        + '<span style="font-size:10px;color:var(--t3);margin-left:4px">'+p.qty+' units</span>'
        + '</div></div>'
        + '<div style="background:var(--bd);border-radius:99px;height:6px">'
        + '<div style="background:linear-gradient(90deg,var(--g),#F0C866);border-radius:99px;height:6px;width:'+pct+'%;transition:width .6s ease"></div>'
        + '</div></div>';
    }).join('');
  },

  /* ── SALES TREND (SVG area chart, dashboard) ─────────────────────────────
     Each period is a rolling window ending today, compared with the same
     length of time just before it. */
  trendPeriods: {
    week:    { btn: 'Week',    title: 'last 7 days',    vs: 'vs last week' },
    month:   { btn: 'Month',   title: 'last 30 days',   vs: 'vs month before' },
    quarter: { btn: 'Quarter', title: 'last 13 weeks',  vs: 'vs quarter before' },
    year:    { btn: 'Year',    title: 'last 12 months', vs: 'vs year before' }
  },

  // Points, total and % change for one period. Dates are 'YYYY-MM-DD' strings (as sales are saved).
  trendData: function(sales, period, today) {
    var DAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    var MONS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    if (!Charts.trendPeriods.hasOwnProperty(period)) period = 'week';
    var y = +today.slice(0, 4), m = +today.slice(5, 7) - 1, day = +today.slice(8, 10);
    function iso(yy, mm, dd) { return new Date(Date.UTC(yy, mm, dd)).toISOString().slice(0, 10); }
    function ago(n) { return iso(y, m, day - n); }
    function nice(s) { return +s.slice(8, 10) + ' ' + MONS[+s.slice(5, 7) - 1]; }

    var points = [], prevStart, prevEnd, i, from, to;
    if (period === 'year') {
      for (i = 11; i >= 0; i--) {
        from = iso(y, m - i, 1);
        to   = i ? iso(y, m - i + 1, 0) : today;
        points.push({ from: from, to: to, label: MONS[+from.slice(5, 7) - 1], tip: MONS[+from.slice(5, 7) - 1] + ' ' + from.slice(0, 4) });
      }
      // Stop at the same day last year, so this part-finished month is compared fairly
      prevStart = iso(y, m - 23, 1);
      prevEnd   = (y - 1) + today.slice(4);
    } else {
      var count = { week: 7, month: 30, quarter: 13 }[period];
      var size  = period === 'quarter' ? 7 : 1;
      var every = { week: 1, month: 7, quarter: 3 }[period]; // how often the axis is labelled
      for (i = count - 1; i >= 0; i--) {
        from = ago(i * size + size - 1);
        to   = ago(i * size);
        points.push({
          from: from, to: to,
          label: i === 0 ? 'Today' : i % every ? ''
            : period === 'week' ? DAYS[new Date(to + 'T00:00:00Z').getUTCDay()] : nice(to),
          tip: size > 1 ? nice(from) + ' – ' + nice(to) : nice(to)
        });
      }
      prevStart = ago(count * size * 2 - 1);
      prevEnd   = ago(count * size);
    }

    var byDay = {}, first = null, prev = 0, total = 0;
    sales.forEach(function(s) {
      if (!s.date) return;
      byDay[s.date] = (byDay[s.date] || 0) + (parseFloat(s.total) || 0);
      if (!first || s.date < first) first = s.date;
    });
    points.forEach(function(p) { p.value = 0; });
    Object.keys(byDay).forEach(function(d) {
      if (d >= prevStart && d <= prevEnd) prev += byDay[d];
      points.forEach(function(p) { if (d >= p.from && d <= p.to) { p.value += byDay[d]; total += byDay[d]; } });
    });
    // No % when records don't cover the whole earlier period: it would overstate the growth
    var covered = first !== null && first <= prevStart;
    return {
      period: period, points: points, total: total, prev: prev,
      change: covered && prev > 0 ? Math.round(((total - prev) / prev) * 100) : null
    };
  },

  salesTrend: function(sales, cur, showMoney, period) {
    cur = cur || '$';
    var data = Charts.trendData(sales, period, Utils.today());
    var info = Charts.trendPeriods[data.period];
    var points = data.points, last = points.length - 1, chg = data.change;

    function compact(v) {
      if (v >= 1e6) return cur + (v / 1e6).toFixed(1) + 'M';
      if (v >= 1e3) return cur + (v / 1e3).toFixed(1) + 'k';
      return cur + Math.round(v);
    }
    // Draw narrower on phones so labels stay readable instead of shrinking
    var narrow = (window.innerWidth || 1024) < 640;
    var W = narrow ? 340 : 640, H = narrow ? 190 : 210, padX = narrow ? 18 : 22, top = 30, bottom = 30;
    var vals = points.map(function(p) { return p.value; });
    var max = Math.max.apply(null, vals.concat([1])) * 1.12;
    var step = (W - padX * 2) / last;
    var pts = vals.map(function(v, i) {
      return [padX + i * step, top + (H - top - bottom) * (1 - v / max)];
    });
    // Too many points to label them all: show the best one, and the latest if there is room
    var peak = vals.indexOf(Math.max.apply(null, vals));
    var labelAll = step >= 40;
    function showVal(i) { return labelAll || i === peak || (i === last && (last - peak) * step >= 44); }
    var showDots = step >= 20;

    var line = pts.map(function(p, i){ return (i ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1); }).join(' ');
    var base = H - bottom;
    var area = line + ' L' + pts[last][0].toFixed(1) + ' ' + base + ' L' + pts[0][0].toFixed(1) + ' ' + base + ' Z';
    var grid = [0, 0.5, 1].map(function(f){
      var y = (top + (H - top - bottom) * f).toFixed(1);
      return '<line class="grid" x1="0" x2="' + W + '" y1="' + y + '" y2="' + y + '" stroke-dasharray="' + (f === 1 ? '0' : '3 5') + '"/>';
    }).join('');
    var marks = pts.map(function(p, i) {
      var x = p[0].toFixed(1), now = i === last;
      return '<g><title>' + points[i].tip + ': ' + (showMoney ? Utils.cur(vals[i], cur) : 'hidden') + '</title>'
        + '<rect class="hit" x="' + (p[0] - step / 2).toFixed(1) + '" y="0" width="' + step.toFixed(1) + '" height="' + H + '"/>'
        + (showMoney && vals[i] > 0 && showVal(i) ? '<text class="val" x="' + x + '" y="' + (p[1] - 10).toFixed(1) + '" text-anchor="middle">' + compact(vals[i]) + '</text>' : '')
        + (showDots || now || (i === peak && vals[i] > 0) ? '<circle class="dot' + (now ? ' today' : '') + '" cx="' + x + '" cy="' + p[1].toFixed(1) + '" r="' + (now ? 5 : 4) + '"/>' : '')
        + (points[i].label ? '<text class="axis" x="' + x + '" y="' + (H - 8) + '" text-anchor="middle"' + (now ? ' style="fill:var(--g);font-weight:700"' : '') + '>' + points[i].label + '</text>' : '')
        + '</g>';
    }).join('');
    var badge = chg === null ? ''
      : '<span class="trend-chg ' + (chg >= 0 ? 'up' : 'down') + '">' + (chg >= 0 ? '▲ ' : '▼ ') + Math.abs(chg) + '% ' + info.vs + '</span>';
    var filter = '<div class="trend-seg" role="group" aria-label="Sales chart period">'
      + Object.keys(Charts.trendPeriods).map(function(k) {
        var on = k === data.period;
        return '<button type="button" data-period="' + k + '" class="' + (on ? 'on' : '') + '" aria-pressed="' + on + '" onclick="Dashboard.setTrend(\'' + k + '\')">' + Charts.trendPeriods[k].btn + '</button>';
      }).join('') + '</div>';

    return '<div class="trend-card" id="dash-trend">'
      + filter
      + '<div class="trend-head"><div>'
      + '<div class="trend-title">' + Icons.svg('chart-line', 18) + 'Sales — ' + info.title + '</div>'
      + '<div class="trend-total">' + (showMoney ? Utils.cur(data.total, cur) : '— — —') + '</div>'
      + '</div>' + (showMoney ? badge : '') + '</div>'
      + '<svg class="trend-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Sales for the ' + info.title + '">'
      + '<defs><linearGradient id="trendFill" x1="0" x2="0" y1="0" y2="1">'
      + '<stop offset="0%" style="stop-color:var(--g);stop-opacity:.32"/><stop offset="100%" style="stop-color:var(--g);stop-opacity:0"/>'
      + '</linearGradient></defs>'
      + grid
      + '<path d="' + area + '" fill="url(#trendFill)"/>'
      + '<path class="line" d="' + line + '"/>'
      + marks
      + '</svg></div>';
  },

  /* ── PROFIT TREND (7-day sparkline) ──────────────────────────────────── */
  profitSparkline: function(sales, expenses, cur) {
    var today = new Date();
    var data  = []; var lbls = [];
    for (var i=6; i>=0; i--) {
      var d  = new Date(today); d.setDate(d.getDate()-i);
      var ds = d.toISOString().slice(0,10);
      var rev = sales.filter(function(s){ return s.date===ds; })
                     .reduce(function(a,s){ return a+(parseFloat(s.total)||0); }, 0);
      var exp = expenses.filter(function(e){ return e.date===ds; })
                        .reduce(function(a,e){ return a+(parseFloat(e.amount)||0); }, 0);
      data.push(rev - exp);
      var days=['Su','Mo','Tu','We','Th','Fr','Sa'];
      lbls.push(days[d.getDay()]);
    }
    var max = Math.max.apply(null, data.map(function(v){return Math.abs(v);}).concat([1]));
    return data.map(function(v,i){
      var pct  = Math.max(3, Math.round((Math.abs(v)/max)*100));
      var col  = v >= 0 ? 'var(--ok)' : 'var(--er)';
      return '<div class="bar-col">'
        + '<div style="background:'+col+';border-radius:4px 4px 0 0;height:'+pct+'%;min-height:3px;margin-top:auto"></div>'
        + '<div class="bar-lbl">'+lbls[i]+'</div></div>';
    }).join('');
  },
};
