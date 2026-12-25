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

  /* ── SALES TREND (SVG bar chart, dashboard) ─────────────────────────────
     Each period is a rolling window ending today, compared with the same
     length of time just before it. */
  trendPeriods: {
    week:    { btn: 'Week',    title: 'last 7 days',    before: 'the week before',     unit: 'day' },
    month:   { btn: 'Month',   title: 'last 4 weeks',   before: 'the 4 weeks before',  unit: 'week' },
    quarter: { btn: 'Quarter', title: 'last 13 weeks',  before: 'the 13 weeks before', unit: 'week' },
    year:    { btn: 'Year',    title: 'last 12 months', before: 'the year before',     unit: 'month' }
  },

  trendHint: 'Tap a bar to see its amount',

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
      var count = { week: 7, month: 4, quarter: 13 }[period];
      var size  = period === 'week' ? 1 : 7;
      var every = { week: 1, month: 1, quarter: 3 }[period]; // how often the axis is labelled
      for (i = count - 1; i >= 0; i--) {
        from = ago(i * size + size - 1);
        to   = ago(i * size);
        var wd = DAYS[new Date(to + 'T00:00:00Z').getUTCDay()];
        points.push({
          from: from, to: to,
          label: period === 'month' ? (from.slice(5, 7) === to.slice(5, 7) ? +from.slice(8, 10) : nice(from)) + '–' + nice(to)
            : i === 0 ? 'Today' : i % every ? ''
            : period === 'week' ? wd : nice(to),
          tip: size > 1 ? nice(from) + ' – ' + nice(to) : wd + ' ' + nice(to)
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
    // Average per bar, leaving out time before the business had any sales recorded
    var active = points.filter(function(p) { return first !== null && p.to >= first; }).length;
    return {
      period: period, points: points, total: total, prev: prev,
      avg: active > 1 && total > 0 ? total / active : null,
      change: covered && prev > 0 ? Math.round(((total - prev) / prev) * 100) : null
    };
  },

  // "You sold $156 less than the week before (16% down)"
  trendSentence: function(data, money) {
    if (data.change === null) return '';
    var before = Charts.trendPeriods[data.period].before, diff = data.total - data.prev, pct = Math.abs(data.change);
    if (Math.abs(diff) < 0.005) return 'You sold the same as ' + before;
    return 'You sold ' + money(Math.abs(diff)) + (diff > 0 ? ' more' : ' less') + ' than ' + before
      + ' (' + (pct < 1 ? 'less than 1' : pct) + '% ' + (diff > 0 ? 'up' : 'down') + ')';
  },

  salesTrend: function(sales, cur, showMoney, period) {
    cur = cur || '$';
    var data = Charts.trendData(sales, period, Utils.today());
    var info = Charts.trendPeriods[data.period];
    var points = data.points, last = points.length - 1;
    function money(v) { return Utils.cur(v, cur); }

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
    var step = (W - padX * 2) / points.length;
    var barW = Math.min(narrow ? 24 : 34, step * 0.68);
    var base = H - bottom;
    // Too many bars to label them all: show the best one, and the latest if there is room
    var peak = vals.indexOf(Math.max.apply(null, vals));
    var hasPeak = vals[peak] > 0;
    var labelAll = step >= 40;
    function showVal(i) { return labelAll || i === peak || (i === last && (last - peak) * step >= 44); }

    var axis = '<line class="grid" x1="0" x2="' + W + '" y1="' + base + '" y2="' + base + '"/>';
    var avgY = data.avg === null ? 0 : (base - (base - top) * data.avg / max).toFixed(1);
    var avgLine = data.avg === null ? '' : '<line class="avg" x1="0" x2="' + W + '" y1="' + avgY + '" y2="' + avgY + '"/>';
    var amounts = ''; // drawn last, so the average line never crosses them out
    var marks = vals.map(function(v, i) {
      var cx = padX + (i + 0.5) * step, x = cx.toFixed(1), now = i === last;
      var h = v > 0 ? Math.max(3, (base - top) * v / max) : 0;
      var r = Math.min(4, barW / 2, h), y = base - h, left = cx - barW / 2;
      if (showMoney && v > 0 && showVal(i)) amounts += '<text class="val" x="' + x + '" y="' + (y - 7).toFixed(1) + '" text-anchor="middle">' + compact(v) + '</text>';
      // Rounded top, square on the baseline
      var bar = h ? '<path class="bar' + (i === peak ? ' best' : '') + '" d="M' + left.toFixed(1) + ' ' + base + 'V' + (y + r).toFixed(1)
        + 'q0 ' + -r + ' ' + r + ' ' + -r + 'h' + (barW - r * 2).toFixed(1) + 'q' + r + ' 0 ' + r + ' ' + r + 'V' + base + 'z"/>' : '';
      var tip = Utils.esc(points[i].tip + ': ' + (showMoney ? money(v) : 'amount hidden'));
      return '<g class="trend-pick" role="button" tabindex="0" aria-pressed="false" aria-label="' + tip + '" data-tip="' + tip + '"'
        + ' onclick="Dashboard.pickTrend(this)" onkeydown="if(event.key===\'Enter\'||event.key===\' \'){event.preventDefault();Dashboard.pickTrend(this)}">'
        + '<title>' + tip + '</title>'
        + '<rect class="hit" x="' + (cx - step / 2).toFixed(1) + '" y="0" width="' + step.toFixed(1) + '" height="' + H + '"/>'
        + bar
        + (points[i].label ? '<text class="axis" x="' + x + '" y="' + (H - 8) + '" text-anchor="middle"' + (now ? ' style="fill:var(--g);font-weight:700"' : '') + '>' + points[i].label + '</text>' : '')
        + '</g>';
    }).join('');
    var key = '<div class="trend-key">'
      + (hasPeak ? '<span><i class="k-best"></i>Best ' + info.unit + ': ' + points[peak].tip + '</span>' : '')
      + (data.avg === null ? '' : '<span><i class="k-avg"></i>Average ' + info.unit + (showMoney ? ': ' + money(data.avg) : '') + '</span>')
      + '</div>';
    var words = showMoney ? Charts.trendSentence(data, money) : '';
    var way = data.total > data.prev ? 'up' : data.total < data.prev ? 'down' : '';
    var say = words ? '<div class="trend-say ' + way + '">' + (way ? '<span aria-hidden="true">' + (way === 'up' ? '▲' : '▼') + '</span>' : '') + words + '</div>' : '';
    var filter = '<div class="trend-seg" role="group" aria-label="Sales chart period">'
      + Object.keys(Charts.trendPeriods).map(function(k) {
        var on = k === data.period;
        return '<button type="button" data-period="' + k + '" class="' + (on ? 'on' : '') + '" aria-pressed="' + on + '" onclick="Dashboard.setTrend(\'' + k + '\')">' + Charts.trendPeriods[k].btn + '</button>';
      }).join('') + '</div>';

    return '<div class="trend-card" id="dash-trend">'
      + filter
      + '<div class="trend-title">' + Icons.svg('chart-bar', 18) + 'Sales — ' + info.title + '</div>'
      + '<div class="trend-total">' + (showMoney ? money(data.total) : '— — —') + '</div>'
      + say
      + '<svg class="trend-svg" viewBox="0 0 ' + W + ' ' + H + '" role="group" aria-label="Sales for the ' + info.title + '">'
      + axis
      + marks
      + avgLine
      + amounts
      + '</svg>'
      + (showMoney && hasPeak ? '<div class="trend-read" aria-live="polite">' + Charts.trendHint + '</div>' : '')
      + key
      + '</div>';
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
