// Variables used by Scriptable.
// icon-color: deep-green; icon-glyph: wallet;
const assets = [
  { id: "geram24", name: "طلای 24 عیار", unit: "گرم" },
  { id: "geram18", name: "طلای 18 عیار", unit: "گرم" },
  { id: "price_dollar_rl", name: "دلار آزاد", unit: "دلار", marketUnit: "اسکناس" },
  { id: "rob", name: "ربع‌سکه", unit: "عدد" },
  { id: "nim", name: "نیم‌سکه", unit: "عدد" },
  { id: "sekeb", name: "سکه تمام بهار آزادی", unit: "عدد" },
  { id: "sekee", name: "سکه امامی", unit: "عدد" },
  { id: "silver_999", name: "نقره 999", unit: "گرم" }
];

function latinDigits(text) {
  return String(text)
    .replace(/[۰-۹]/g, c => String(c.charCodeAt(0) - 0x6f0))
    .replace(/[٠-٩]/g, c => String(c.charCodeAt(0) - 0x660))
    .replace(/٫/g, ".").replace(/٬/g, ",");
}
function normalize(text) { return latinDigits(text).trim(); }

function quantity(text) {
  const clean = normalize(text);
  if (!clean) return "0";
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,6})?$/.test(clean)) return null;
  const number = clean.replace(/,/g, "");
  return number.split(".")[0].length <= 12 ? number : null;
}

function readQuote(html, asset, url) {
  const capture = pattern => (html.match(pattern) || [])[1]?.trim();
  const canonical = capture(/<link\s+rel=["']canonical["']\s+href=["']([^"']+)/i);
  const currency = capture(/واحد پولی\s*:\s*<\/span>\s*<span\b[^>]*>([^<]+)</i);
  const unit = capture(/واحد حجمی\s*:\s*<\/span>\s*<span\b[^>]*>([^<]+)</i);
  const price = normalize(capture(/<span\b[^>]*\bdata-col=["']info\.last_trade\.PDrCotVal["'][^>]*>([^<]+)</i) || "");
  if (canonical !== url || currency !== "ریال" || unit !== (asset.marketUnit || asset.unit) ||
      !/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(price) || BigInt(price.replace(/,/g, "")) <= 0n) {
    throw Error("نرخ معتبر پیدا نشد");
  }
  return {
    rials: price.replace(/,/g, ""),
    stamp: capture(/>\s*زمان ثبت آخرین نرخ\s*<\/td>\s*<td\b[^>]*>([^<]+)</i) || ""
  };
}

async function download(url, accept, timeout = 8) {
  const request = new Request(url);
  request.timeoutInterval = timeout;
  request.headers = { Accept: accept, "Cache-Control": "no-cache" };
  const body = await request.loadString();
  const status = Number(request.response?.statusCode);
  if (status !== 200) throw Error("HTTP " + status);
  return body;
}

function reason(error) {
  return String(error?.message || error).slice(0, 180);
}

function feedQuote(row) {
  const n = normalize(String(row?.p ?? ""));
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(n)) return null;
  const rials = n.replace(/,/g, "");
  if (BigInt(rials) === 0n) return null;
  return { rials, stamp: String(row.t || row.ts || "") };
}

async function refreshMarket(state) {
  const errors = [];
  let feed = {};
  let feedError = "";
  try {
    const body = await download("https://call1.tgju.org/ajax.json", "application/json", 5);
    try { feed = JSON.parse(body).current || {}; }
    catch { throw Error("پاسخ سرور در قالب فهرست نرخ‌ها نبود"); }
  } catch (e) { feedError = reason(e); }

  // Fetch the market board once, with a profile fallback for individual missing quotes.
  await Promise.all(assets.map(async asset => {
    let quote = feedQuote(feed[asset.id]);
    if (!quote) {
      try {
        const url = "https://www.tgju.org/profile/" + asset.id;
        quote = readQuote(await download(url, "text/html"), asset, url);
      } catch (e) {
        errors.push({ id: asset.id, message: asset.name + "\nفهرست نرخ‌ها: " +
          (feedError || "نرخ موجود نبود") + "\nصفحهٔ دارایی: " + reason(e) });
        return;
      }
    }
    state.quotes[asset.id] = { ...quote, received: Date.now() };
  }));
  return errors;
}

function valuation(amount, quote) {
  const [whole, fraction = ""] = amount.split(".");
  const millionths = BigInt(whole) * 1000000n + BigInt(fraction.padEnd(6, "0"));
  return millionths * BigInt(quote.rials);
}

function toman(millionthsOfRial) {
  const rounded = (millionthsOfRial + 5000000n) / 10000000n;
  return rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",") + " تومان";
}

const dayMS = 86400000;
function dayOf(time) {
  if (typeof Intl !== "undefined" && Intl.DateTimeFormat) {
    const formatter = new Intl.DateTimeFormat("en-US", {year:"numeric", month:"2-digit", day:"2-digit", timeZone:"Asia/Tehran"});
    if (typeof formatter.formatToParts === "function") {
      const parts = formatter.formatToParts(new Date(time));
      const take = key => parts.find(x => x.type === key).value;
      return [take("year"), take("month"), take("day")].join("-");
    }
  }
  // Tehran has used UTC+03:30 year-round since 2023.
  return new Date(time + 210 * 60000).toISOString().slice(0,10);
}
function offsetDay(day, offset) {
  return new Date(Date.parse(day + "T12:00:00Z") + offset * dayMS).toISOString().slice(0,10);
}
function displayDay(day) {
  return new Date(day + "T12:00:00Z").toLocaleDateString("fa-IR-u-nu-latn", {year:"numeric",month:"short",day:"numeric",timeZone:"Asia/Tehran"});
}
function micros(text) { return valuation(text, {rials:"1"}); }
function amountText(n) {
  const digits = (n % 1000000n).toString().padStart(6,"0").replace(/0+$/, "");
  return (n / 1000000n).toString() + (digits ? "." + digits : "");
}
function migrate(state, today) {
  if (!state.quotes) {
    state.quotes = {};
    assets.forEach((a,i) => {
      const q = state.market?.quotes?.[i];
      if (q) state.quotes[a.id] = {...q, received:state.market.received};
    });
  }
  // Older saves have three positional entries. The catalogue is append-only.
  const expand = values => assets.map((_,i) => quantity(String(values?.[i] ?? "0")) ?? "0");
  state.amounts = expand(state.amounts);
  if (!state.book) state.book = {since:today, opening:state.amounts.slice(), changes:[]};
  state.book.opening = expand(state.book.opening);
  if (!Array.isArray(state.selectedAssets)) {
    // Include a sold holding if it already contributes to the user's tracked history.
    state.selectedAssets = assets.filter((a,i)=>micros(state.amounts[i]) || micros(state.book.opening[i]) ||
      state.book.changes.some(change=>change.id===a.id)).map(a=>a.id);
  }
  return state;
}
function applyChange(state, action, now) {
  const i = assets.findIndex(a => a.id === action.asset);
  if (state.book.changes.some(x => x.token === action.token)) return;
  const n = quantity(String(action.amount));
  if (i < 0 || !["add","set"].includes(action.mode) || !String(action.amount).trim() || n === null)
    throw Error("یک مقدار معتبر با حداکثر شش رقم اعشار وارد کن.");
  if (!state.selectedAssets.includes(action.asset)) throw Error("ابتدا این دارایی را به سبد اضافه کن.");
  if (assets[i].unit === "عدد" && micros(n)%1000000n !== 0n) throw Error("تعداد سکه را به صورت عدد صحیح وارد کن.");
  const old = micros(state.amounts[i]);
  if (action.mode === "set" && old !== micros(action.previous)) throw Error("موجودی تغییر کرده است. مقدار جدید را دوباره بررسی کن.");
  const next = action.mode === "set" ? micros(n) : old + micros(n);
  if (next === old || next > 999999999999999999n) throw Error(next === old ? "موجودی تغییری نکرده است." : "مقدار بیش از حد مجاز است.");
  const q = state.quotes[action.asset];
  state.amounts[i] = amountText(next);
  state.book.changes.push({token:action.token, id:action.asset, date:dayOf(now), time:now,
    delta:(next-old).toString(), rate:q && now-q.received < 600000 ? q.rials : null});
}
function archiveRows(data) {
  if (!Array.isArray(data)) throw Error("قالب آرشیو TGJU تغییر کرده است.");
  const days = {};
  for (const row of data) {
    if (!Array.isArray(row)) continue;
    const day = String(row[6]).replace(/\//g,"-");
    const q = feedQuote({p:row[3]});
    if (/^20\d\d-\d\d-\d\d$/.test(day) && q) days[day] = q.rials;
  }
  if (!Object.keys(days).length) throw Error("آرشیو TGJU خالی است.");
  return days;
}
async function loadArchives(cache, ids, today) {
  const errors = [];
  await Promise.all(ids.map(async id => {
    if (cache[id]?.fetched === today) return;
    try {
      const url = "https://api.tgju.org/v1/market/indicator/summary-table-data/" + id + "?lang=fa&order_dir=desc&start=0&length=400";
      const days = archiveRows(JSON.parse(await download(url,"application/json")).data);
      cache[id] = {fetched:today, days};
    } catch (e) { errors.push(assets.find(a => a.id === id).name + " • آرشیو: " + reason(e)); }
  }));
  return errors;
}
function closeAt(cache, id, day) {
  const entries = cache[id]?.days;
  if (!entries) return null;
  // A holiday uses the last available close. A long gap is reported as missing.
  for (let ago=0; ago<=14; ago++) {
    const d = offsetDay(day,-ago);
    if (entries[d]) return {day:d, rate:BigInt(entries[d])};
  }
  return null;
}
function weightsAt(state, day) {
  const amounts = state.book.opening.map(micros);
  for (const e of state.book.changes) {
    if (e.date <= day) amounts[assets.findIndex(a => a.id===e.id)] += BigInt(e.delta);
  }
  return amounts.map((n,i)=>state.selectedAssets.includes(assets[i].id) ? n : 0n);
}
function historicalValue(weights, cache, day) {
  let total = 0n;
  const dates = new Set();
  for (const [i,n] of weights.entries()) {
    if (!n) continue;
    const quote = closeAt(cache,assets[i].id,day);
    if (!quote) return null;
    total += n * quote.rate;
    dates.add(quote.day);
  }
  return {total,dates:[...dates].sort()};
}
function signed(n) { return (n<0n ? "−" : n>0n ? "+" : "") + toman(n<0n ? -n : n); }
function periodReport(state, cache, today, span, current, showChart = true) {
  const day = offsetDay(today,-span);
  const known = day >= state.book.since;
  const weights = known ? weightsAt(state,day) : state.amounts.map((n,i)=>state.selectedAssets.includes(assets[i].id) ? micros(n) : 0n);
  const base = historicalValue(weights,cache,day);
  const period = {known, date:displayDay(day), start:displayDay(state.book.since)};
  if (!base || current === null) return period;
  const change = current-base.total;
  const percent = base.total === 0n ? null : Number(change*10000n/base.total)/100;
  Object.assign(period,{difference:signed(change), trend:change>0n ? "up" : change<0n ? "down" : "flat",
    percent:percent===null ? null : percent.toLocaleString("fa-IR-u-nu-latn",{maximumFractionDigits:2})+"%",
    base:toman(base.total), closeDates:base.dates.map(displayDay).join("، ")});
  if (showChart) {
    const steps = Math.min(20, span);
    period.series = Array.from({length:steps+1},(_,i) => {
      if (i===steps) return Number(current)/1e7;
      const d = offsetDay(day,Math.round(span*i/steps));
      const v = historicalValue(known ? weightsAt(state,d) : weights,cache,d);
      return v ? Number(v.total)/1e7 : null;
    });
  }
  if (known) {
    let flow=0n, estimated=false;
    for (const e of state.book.changes) {
      if (e.date <= day || !state.selectedAssets.includes(e.id)) continue;
      const rate = e.rate ? BigInt(e.rate) : closeAt(cache,e.id,e.date)?.rate;
      if (!rate) return period;
      if (!e.rate) estimated=true;
      flow += BigInt(e.delta)*rate;
    }
    Object.assign(period,{flow:signed(flow), market:signed(change-flow),estimated});
  }
  return period;
}
function dashboard(state, cache, status, now, selectedPeriod) {
  let total=0n, complete=true;
  const positions=assets.map((asset,i) => {
    const q=state.quotes[asset.id];
    const n=micros(state.amounts[i]);
    const selected=state.selectedAssets.includes(asset.id);
    if (selected && n && !q) complete=false;
    const value=q ? n*BigInt(q.rials) : 0n;
    if (selected) total+=value;
    return {...asset, selected, amount:state.amounts[i], value:!n || q ? toman(value) : "در انتظار نرخ",
      rate:q ? toman(BigInt(q.rials)*1000000n) : null, stamp:q?.stamp, received:q ? new Date(q.received).toLocaleString("fa-IR-u-nu-latn") : null};
  });
  const result=complete ? total : null;
  const today=dayOf(now);
  return {total:complete ? toman(total).replace(" تومان","") : "—", positions,status,
    periods:[1,7,30,365].map((span,i) => periodReport(state,cache,today,span,result,selectedPeriod===undefined || selectedPeriod===i))};
}
async function message(title, text) {
  const box = new Alert();
  box.title = title;
  box.message = latinDigits(text);
  box.addAction("باشه");
  await box.presentAlert();
}

// Show unavailable samples as gaps, including days when the archive has no usable rate.
function trendLine(series) {
  const values = (series || []).filter(Number.isFinite);
  if (values.length < 2) return "";
  const low = Math.min(...values), high = Math.max(...values);
  return series.map(n => !Number.isFinite(n) ? " " : "▁▂▃▄▅▆▇█"[high === low ? 3 : Math.round(7 * (n-low)/(high-low))]).join("");
}

async function run() {
  const files = FileManager.local();
  const path = files.joinPath(files.libraryDirectory(), "daraei-v1.json");
  const historyPath = files.joinPath(files.libraryDirectory(), "daraei-history-v1.json");
  const read = () => migrate(files.fileExists(path) ? JSON.parse(files.readString(path)) : {}, dayOf(Date.now()));
  const write = s => files.writeString(path, JSON.stringify(s));
  let state = read();
  write(state);
  let cache = {};
  if (files.fileExists(historyPath)) {
    try { cache = JSON.parse(files.readString(historyPath)) || {}; } catch { cache = {}; }
  }
  const freshFor = 60000;
  let status = "", quoteErrors = [], selected = 0;
  let active = true, presented = false;
  let screen = {kind:"dashboard"};
  const table = new UITable();
  table.showSeparators = false;
  let fetching = false;
  const waitingForRates = new Set();
  const archiveJobs = new Set(), archiveErrors = new Map();
  const labels = ["روزانه (1 روز)", "هفتگی (7 روز)", "ماهانه (30 روز)", "سالانه (365 روز)"];
  let tab = "portfolio";
  const tabs = [["portfolio","دارایی‌ها"],["market","بازار"],["performance","عملکرد"]];
  const palettes = {
    day:{canvas:"#F8FAFC", panel:"#FFFFFF", ink:"#0F172A", muted:"#475569", accent:"#0F766E", pressed:"#115E59"},
    night:{canvas:"#101A21", panel:"#19272F", ink:"#F5F9FA", muted:"#B8C6CC", accent:"#81DCCE", pressed:"#A4EEE2"}
  };
  let appearance = state.appearance === "night" ? "night" : "day";
  let colors = makeColors(palettes[appearance]);
  let surfaces = [], paints = [], colorTimer = null;
  function makeColors(palette) {
    return Object.fromEntries(Object.entries(palette).map(([role,hex])=>[role,new Color(hex)]));
  }
  function paint(target, property, color) {
    target[property] = color;
    const role = Object.keys(colors).find(key=>colors[key]===color);
    if (role) paints.push({target,property,role});
  }
  function appendRow(r, background, stretch = 0) {
    paint(r,"backgroundColor",background);
    surfaces.push({row:r,base:r.height,stretch});
    table.addRow(r);
  }
  function fitScreen() {
    // Scriptable exposes screen dimensions in points, but no table background property.
    const height=Device.screenSize().height;
    if (!Number.isFinite(height) || height<=0) return;
    let gap=Math.ceil(height-surfaces.reduce((sum,s)=>sum+s.base,0));
    if (gap<=0) return;
    const total=surfaces.reduce((sum,s)=>sum+s.stretch,0);
    if (total) {
      const unit=Math.min(32,gap/total);
      for (const s of surfaces) {
        const extra=Math.floor(unit*s.stretch);
        if(extra){s.row.height=s.base+extra;gap-=extra;}
      }
    }
    if (gap>0) {
      const footer=new UITableRow();
      footer.height=gap;
      footer.addText("");
      appendRow(footer,colors.canvas);
    }
  }
  function stopColorMotion() {
    if (colorTimer) colorTimer.invalidate();
    colorTimer=null;
  }
  function animatePalette(from) {
    if (typeof Timer==="undefined") return;
    const to=palettes[appearance];
    const start=Date.now();
    function frame(t) {
      const now={};
      for (const role of Object.keys(to)) {
        const channel=offset=>{
          const a=parseInt(from[role].slice(offset,offset+2),16), b=parseInt(to[role].slice(offset,offset+2),16);
          return Math.round(a+(b-a)*t).toString(16).padStart(2,"0");
        };
        now[role]=new Color("#"+channel(1)+channel(3)+channel(5));
      }
      for (const binding of paints) binding.target[binding.property]=now[binding.role];
      table.reload();
    }
    frame(0);
    const timer=Timer.schedule(30,true,()=>{
      if (!active || colorTimer!==timer) return;
      const t=Math.min(1,(Date.now()-start)/240);
      // Switch foreground and surface contrast together at the midpoint.
      const k=t<0.5 ? t*0.36 : 0.82+(t-0.5)*0.36;
      frame(k);
      if(t===1)stopColorMotion();
    });
    colorTimer=timer;
  }
  function toggleAppearance() {
    const next=appearance==="day" ? "night" : "day";
    const latest=read();
    latest.appearance=next;
    write(latest);
    state=latest;
    const from=palettes[appearance];
    stopColorMotion();
    appearance=next;
    colors=makeColors(palettes[next]);
    glyphs.clear();
    markerImage=makeMarker();
    render();
    animatePalette(from);
  }
  // All glyphs are drawn locally from vector paths. Reuse the image across table reloads.
  const glyphs = new Map();
  function glyph(name) {
    if (glyphs.has(name)) return glyphs.get(name);
    const ctx = new DrawContext();
    ctx.size = new Size(54,54);
    ctx.respectScreenScale = true;
    ctx.opaque = false;
    const gold = name==="geram24", bronze = name==="geram18", dollar = name==="price_dollar_rl";
    const ink = name==="buy" || name==="save" ? colors.panel : colors.accent;
    function rect(x,y,w,h,r,fill) {
      const p=new Path(); p.addRoundedRect(new Rect(x,y,w,h),r,r);
      ctx.addPath(p);ctx.setFillColor(fill);ctx.fillPath();
    }
    function line(points,fill=false) {
      const p=new Path();
      points.forEach(([x,y],i)=>{const pt=new Point(x,y); if(i===0)p.move(pt);else p.addLine(pt);});
      if(fill)p.closeSubpath();
      ctx.addPath(p);
      if(fill){ctx.setFillColor(ink);ctx.fillPath();}
      else {ctx.setStrokeColor(ink);ctx.setLineWidth(2.4);ctx.strokePath();}
    }
    function dot(x,y,r){ctx.setFillColor(ink);ctx.fillEllipse(new Rect(x-r,y-r,2*r,2*r));}
    if(gold || bronze) {
      if(gold){
        line([[23,17],[31,17],[34,23],[20,23]],true);
        line([[16,26],[24,26],[27,33],[13,33]],true);
        line([[29,26],[37,26],[40,33],[27,33]],true);
      }else{
        line([[15,28],[26,19],[38,22],[27,31],[15,28]]);
        line([[15,28],[15,33],[27,36],[38,27],[38,22]]);line([[27,31],[27,36]]);
      }
    } else if(["rob","nim","sekeb","sekee"].includes(name)){
      ctx.setStrokeColor(ink);ctx.setLineWidth(2.4);ctx.strokeEllipse(new Rect(14,14,26,26));
      if(name==="rob")line([[27,16],[27,27],[38,27]]);
      else if(name==="nim")line([[27,16],[27,38]]);
      else if(name==="sekeb")ctx.strokeEllipse(new Rect(19,19,16,16));
      else line([[27,18],[34,27],[27,36],[20,27],[27,18]]);
    } else if(name==="silver_999"){
      line([[14,32],[19,22],[34,19],[40,28],[35,34],[14,32]]);
      line([[19,22],[34,25],[40,28]]);line([[34,25],[35,34]]);
    } else if(dollar){
      line([[14,19],[40,19],[40,35],[14,35],[14,19]]);dot(27,27,4);
      line([[14,24],[19,19]]);line([[35,35],[40,30]]);
    } else if(name==="wallet"){
      line([[16,22],[32,16],[36,21]]);line([[15,22],[38,22],[38,37],[15,37],[15,22]]);
      line([[38,27],[31,27],[31,32],[38,32]]);
    } else if(name==="buy"){
      line([[15,27],[27,33],[39,27]]);line([[15,32],[27,38],[39,32]]);
      line([[27,13],[27,25]]);line([[21,19],[33,19]]);
    } else if(name==="market"){
      for(const [x,y,t,b] of [[17,22,17,34],[27,17,13,31],[37,26,20,39]]){
        line([[x,t],[x,b]]);rect(x-3,y,6,8,2,ink);
      }
    } else if(name==="chart"){
      line([[16,16],[16,37],[39,37]]);line([[19,31],[25,24],[29,27],[38,16]]);
    } else if(name==="clock"){
      ctx.setStrokeColor(ink);ctx.setLineWidth(2.4);ctx.strokeEllipse(new Rect(15,15,24,24));
      line([[27,19],[27,27],[33,30]]);
    } else if(name==="edit"){
      line([[17,36],[19,29],[32,16],[38,22],[25,35],[17,36]]);
      line([[29,19],[35,25]]);
    } else if(name==="refresh"){
      line([[36,23],[32,18],[24,17],[18,21],[15,27]]);line([[36,16],[36,23],[29,23]]);
      line([[18,31],[22,36],[30,37],[36,33],[39,27]]);line([[18,38],[18,31],[25,31]]);
    } else if(name==="save"){
      line([[16,27],[24,35],[39,18]]);
    } else if(name==="back"){
      line([[16,27],[37,27],[29,19]]);line([[37,27],[29,35]]);
    }
    const image=ctx.getImage();
    glyphs.set(name,image);
    return image;
  }
  // Named fonts in a native Scriptable table must already be available to iOS.
  const fontCache = new Map();
  function interfaceFont(size, heading = false) {
    const key = size + (heading ? "-heading" : "-body");
    if (fontCache.has(key)) return fontCache.get(key);
    const regular = ["IRANYekan", "IRANYekan-Regular", "IRANYekanX-Regular"];
    const names = heading ? ["IRANYekan-Bold", "IRANYekanX-Bold", ...regular] : regular;
    let font;
    for (const name of names) {
      try { font = new Font(name, size); } catch { continue; }
      if (font) break;
    }
    if (!font) font = heading ? Font.semiboldSystemFont(size) : Font.systemFont(size);
    fontCache.set(key, font);
    return font;
  }
  function textCell(r, title, subtitle, style = {}) {
    const cell = r.addText(latinDigits(title), latinDigits(subtitle || ""));
    cell.rightAligned();
    paint(cell,"titleColor",style.color || colors.ink);
    paint(cell,"subtitleColor",style.subtitleColor || colors.muted);
    cell.titleFont = interfaceFont(style.size || 17, true);
    cell.subtitleFont = interfaceFont(14);
    return cell;
  }
  function row(title, subtitle, options = {}) {
    const r = new UITableRow();
    r.height = options.height || (subtitle ? 62 : 46);
    if (options.themeButton) {
      const b=r.addButton(appearance==="day" ? "☾ حالت شب" : "☀ حالت روز");
      b.widthWeight=29;
      b.centerAligned();
      b.titleFont=interfaceFont(14,true);
      paint(b,"titleColor",colors.accent);
      b.dismissOnTap=false;
      b.onTap=toggleAppearance;
    }
    const cell=textCell(r, title, subtitle, options);
    if(options.icon) {
      cell.widthWeight=options.themeButton?57:86;
      const symbol=r.addImage(glyph(options.icon));
      symbol.widthWeight=14;
      symbol.centerAligned();
    }
    if (options.tap) {
      const owner = screen;
      r.dismissOnSelect = false;
      r.onSelect = () => { if (active && screen === owner) options.tap(); };
    }
    appendRow(r,options.bg || colors.panel,options.stretch || 0);
  }
  // The underline moves by changing two spacer widths. The dashboard rows and their tap
  // handlers stay in place while the timer runs.
  const tabOrder = tabs.slice().reverse();
  function makeMarker() {
    const markerContext = new DrawContext();
    markerContext.size = new Size(42,4);
    markerContext.respectScreenScale = true;
    const markerPath = new Path();
    markerPath.addRoundedRect(new Rect(0,0,42,4),2,2);
    markerContext.addPath(markerPath);
    markerContext.setFillColor(colors.accent);
    markerContext.fillPath();
    return markerContext.getImage();
  }
  let markerImage=makeMarker();
  let tabPosition = tabOrder.findIndex(([key])=>key===tab);
  let rail = null, transition = null;
  function stopTransition() {
    if (transition) transition.invalidate();
    transition = null;
  }
  function positionMarker(position) {
    tabPosition = position;
    if (!rail) return;
    // Each tab occupies 100 parts. The underline occupies 36 and stays centered.
    rail.before.widthWeight = 32 + 100*position;
    rail.after.widthWeight = 232 - 100*position;
  }
  function switchTab(key) {
    if (screen.kind!=="dashboard" || tab===key) return;
    stopTransition();
    const from = tabPosition;
    const to = tabOrder.findIndex(([id])=>id===key);
    tab = key;
    render();
    if (typeof Timer==="undefined") {
      positionMarker(to);
      table.reload();
      return;
    }
    const start = Date.now();
    const timer = Timer.schedule(25,true,()=>{
      if (!active || screen.kind!=="dashboard" || transition!==timer) return;
      const t = Math.min(1,(Date.now()-start)/180);
      positionMarker(from+(to-from)*(1-Math.pow(1-t,3)));
      table.reload();
      if (t===1) stopTransition();
    });
    transition = timer;
  }
  function navigation() {
    const strip=new UITableRow();
    strip.height=46;
    strip.dismissOnSelect=false;
    for(const [key,label] of tabOrder) {
      const button=strip.addButton(label);
      button.centerAligned();
      button.widthWeight=1;
      button.titleFont=interfaceFont(16,key===tab);
      paint(button,"titleColor",key===tab ? colors.pressed : colors.muted);
      button.dismissOnTap=false;
      button.onTap=()=>switchTab(key);
    }
    appendRow(strip,colors.panel);
    const line=new UITableRow();
    line.height=6;
    line.cellSpacing=0;
    const before=line.addText("");
    const marker=line.addImage(markerImage);
    marker.widthWeight=36;
    marker.centerAligned();
    rail={before,after:line.addText("")};
    positionMarker(tabPosition);
    appendRow(line,colors.panel);
  }
  function section(title) {
    row(title, "", {bg:colors.canvas, color:colors.muted, size:15, height:44});
  }
  function plot(series, color) {
    const sample = (series || []).filter(Number.isFinite);
    if (sample.length < 2) return;
    if (typeof DrawContext === "undefined") {
      row("روند ارزش", trendLine(series));
      return;
    }
    const width=320, height=48, pad=5;
    const min=Math.min(...sample), max=Math.max(...sample);
    const ctx=new DrawContext();
    ctx.size=new Size(width,height);
    ctx.respectScreenScale=true;
    ctx.opaque=false;
    const path=new Path();
    const grid=new Path();
    for(const y of [pad,height/2,height-pad]){
      grid.move(new Point(pad,y));grid.addLine(new Point(width-pad,y));
    }
    ctx.addPath(grid);ctx.setStrokeColor(new Color(palettes[appearance].muted,0.18));ctx.setLineWidth(0.7);ctx.strokePath();
    let last=null;
    let connected=false;
    series.forEach((v,i)=>{
      if (!Number.isFinite(v)) { connected=false; return; }
      const x=pad+(width-2*pad)*i/(series.length-1);
      const y=max===min ? height/2 : pad+(height-2*pad)*(max-v)/(max-min);
      const point=new Point(x,y);
      if (connected) path.addLine(point);
      else path.move(point);
      connected=true;last=point;
    });
    ctx.addPath(path);
    ctx.setStrokeColor(color);
    ctx.setLineWidth(2);
    ctx.strokePath();
    if(last){ctx.setFillColor(color);ctx.fillEllipse(new Rect(last.x-2.7,last.y-2.7,5.4,5.4));}
    const r=new UITableRow();
    r.height=56;
    r.addImage(ctx.getImage()).centerAligned();
    appendRow(r,colors.panel);
  }
  function navigate(next) {
    stopTransition();
    rail=null;
    tabPosition=tabOrder.findIndex(([key])=>key===tab);
    screen = next;
    render();
    if (typeof Timer==="undefined" || !presented || !surfaces.length) return;
    const header=surfaces[0].row;
    const settled=header.height;
    const start=Date.now();
    header.height=settled+12;
    table.reload();
    const timer=Timer.schedule(25,true,()=>{
      if (!active || transition!==timer) return;
      if (surfaces[0]?.row!==header) {stopTransition();return;}
      const t=Math.min(1,(Date.now()-start)/160);
      header.height=settled+Math.round(12*Math.pow(1-t,2));
      table.reload();
      if(t===1)stopTransition();
    });
    transition=timer;
  }
  function home() { navigate({kind:"dashboard"}); }
  function edit(mode, asset) {
    const index = assets.findIndex(a => a.id === asset.id);
    navigate({kind:"entry", mode, asset, previous:state.amounts[index], value:"", error:"",
      token:Date.now()+"-"+Math.random().toString(36).slice(2)});
  }
  function enterKey(form, key) {
    if (screen !== form) return;
    let value = form.value;
    if (key === "⌫") value = value.slice(0,-1);
    else if (key === ".") {
      if (!value.includes(".")) value = (value || "0") + ".";
    } else {
      value = value === "0" ? key : value + key;
    }
    if (!/^\d{0,12}(?:\.\d{0,6})?$/.test(value)) {
      form.error = "حداکثر 12 رقم صحیح و 6 رقم اعشار وارد کن.";
    } else {
      form.value = value;
      form.error = "";
    }
    render();
  }
  function saveEntry(form) {
    if (screen !== form) return;
    const amount = form.value.replace(/\.$/,"");
    try {
      const latest = read();
      applyChange(latest,{token:form.token, mode:form.mode, asset:form.asset.id, amount, previous:form.previous},Date.now());
      write(latest);
      state = latest;
      if (!latest.book.changes.find(e => e.token === form.token)?.rate) waitingForRates.add(form.token);
    } catch (e) {
      form.error = reason(e);
      render();
      return;
    }
    home();
    refreshDashboard(false);
  }
  function drawPanel() {
    const form = screen;
    if (form.kind === "entry") {
      const a = form.asset;
      const title = form.mode === "add" ? "ثبت خرید" : "تنظیم موجودی کل";
      row(title+" • "+a.name,"موجودی فعلی: "+form.previous+" "+a.unit,{bg:colors.panel,height:76,icon:a.id});
      const hint = (form.mode === "add" ? "مقدار خرید جدید" : "مقدار کل جدید")+" ("+a.unit+")";
      row(form.value ? form.value+" "+a.unit : "— "+a.unit,form.error || hint,
        {height:76,size:25,color:form.error?colors.ink:colors.ink});
      for (const keys of [["1","2","3"],["4","5","6"],["7","8","9"],[".","0","⌫"]]) {
        const r = new UITableRow();
        r.height = 49;
        r.dismissOnSelect = false;
        for (const key of keys) {
          if (key==="." && a.unit==="عدد") {
            r.addText("").widthWeight=1;
            continue;
          }
          const button = r.addButton(key);
          button.dismissOnTap = false;
          button.centerAligned();
          button.widthWeight=1;
          button.titleFont=interfaceFont(20,true);
          paint(button,"titleColor",colors.accent);
          button.onTap = () => enterKey(form,key);
        }
        appendRow(r,colors.panel);
      }
      row("ذخیره","",{bg:colors.accent,color:colors.panel,icon:"save",tap:()=>saveEntry(form)});
      row("انصراف","",{icon:"back",tap:home});
    } else if (form.kind === "selection") {
      row("انتخاب دارایی‌ها","دارایی‌های تیک‌خورده در جمع و عملکرد سبد حساب می‌شوند.",{height:74});
      for (const [i,a] of assets.entries()) {
        const on=form.ids.has(a.id);
        const amount=state.amounts[i];
        row((on ? "✓  " : "○  ")+a.name,micros(amount) ? amount+" "+a.unit : a.unit,{
          icon:a.id,height:54,color:on?colors.accent:colors.muted,tap:()=>{
            if(on) form.ids.delete(a.id); else form.ids.add(a.id);
            render();
          }
        });
      }
      row("ذخیره انتخاب‌ها","با برداشتن تیک، مقدار و سابقه برای انتخاب دوباره حفظ می‌شود.",{
        bg:colors.accent,color:colors.panel,icon:"save",height:74,subtitleColor:colors.panel,tap:()=>{
          const latest=read();
          latest.selectedAssets=assets.filter(a=>form.ids.has(a.id)).map(a=>a.id);
          write(latest);
          state=latest;
          home();
          refreshDashboard(false);
        }
      });
      row("انصراف","",{icon:"back",tap:home});
    } else if (form.kind === "picker") {
      section("ثبت خرید • انتخاب دارایی");
      for (const a of assets.filter(a=>state.selectedAssets.includes(a.id))) row(a.name,a.unit,{icon:a.id,tap:()=>edit("add",a)});
      row("بازگشت","",{icon:"back",tap:home});
    } else if (form.kind === "asset") {
      const a = form.asset;
      row(a.name,a.amount+" "+a.unit+"  •  "+a.value,{height:76,bg:colors.panel,icon:a.id});
      if (a.rate) row("نرخ هر "+a.unit+" • "+a.rate,
        [a.stamp && ("ثبت بازار: "+a.stamp), a.received && ("دریافت: "+a.received)].filter(Boolean).join("  •  "));
      row("ثبت خرید","",{bg:colors.accent,color:colors.panel,icon:"buy",tap:()=>edit("add",a)});
      row("تنظیم موجودی کل","",{icon:"edit",tap:()=>edit("set",a)});
      row("بازگشت","",{icon:"back",tap:home});
    } else {
      section("جزئیات خطای TGJU");
      for (const detail of form.errors) row(detail,"",{height:96,size:14});
      row("بازگشت","",{icon:"back",tap:home});
    }
  }
  function render() {
    if (!active) return;
    stopColorMotion();
    paints=[];
    surfaces=[];
    if (screen.kind !== "dashboard") {
      table.removeAllRows();
      drawPanel();
      fitScreen();
      if (presented) table.reload();
      return;
    }
    const errors = [...quoteErrors.map(e=>e.message), ...archiveErrors.values()];
    // Compute before removing any visible rows so a calculation error can't blank the table.
    const model = dashboard(state, cache, {}, Date.now(),selected);
    table.removeAllRows();
    const header=tab==="portfolio" ? ["دارایی من","wallet"] : tab==="market" ? ["نرخ‌های بازار","market"] : ["عملکرد سرمایه","chart"];
    row(header[0],tab==="market" ? "شبکهٔ اطلاع‌رسانی طلا و ارز · TGJU" : displayDay(dayOf(Date.now())),
      {height:76,size:24,bg:colors.canvas,icon:header[1],themeButton:true,stretch:0.6});
    navigation();
    if (tab==="portfolio") {
      row("ارزش کل سرمایه", "", {height:36,size:15,color:colors.muted});
      const numberSize = model.total.length > 21 ? 19 : model.total.length > 15 ? 24 : 32;
      row(model.total + " تومان", status, {height:86,size:numberSize,bg:colors.panel,stretch:1});
      if (state.selectedAssets.length) row("ثبت خرید", "", {bg:colors.accent,color:colors.panel,icon:"buy",height:54,tap:()=>navigate({kind:"picker"})});
      row("انتخاب دارایی‌ها",state.selectedAssets.length ? "" : "برای شروع، دارایی‌هایی را که داری انتخاب کن.",{
        icon:"edit",color:colors.accent,tap:()=>navigate({kind:"selection",ids:new Set(state.selectedAssets)})
      });
      for (const a of model.positions.filter(a=>a.selected)) {
        row(a.name + "  ·  " + a.amount + " " + a.unit, a.value, {
          icon:a.id,height:66,stretch:1,
          tap:()=>navigate({kind:"asset",asset:a})
        });
      }
    } else if(tab==="market") {
      row("قیمت واحد به تومان",status,{height:67,bg:colors.panel,stretch:1});
      for (const a of model.positions) {
        const title=a.unit==="گرم" ? "هر گرم "+a.name : "هر "+a.name;
        const failed=quoteErrors.some(error=>error.id===a.id);
        let detail=a.rate || (failed ? "نرخ در دسترس نیست" : "در انتظار دریافت نرخ");
        if (a.rate && failed) detail+="  •  ذخیره‌شده: "+a.received;
        else if (a.stamp) detail+="  •  ثبت بازار: "+a.stamp;
        row(title, detail, {height:76,icon:a.id,stretch:1.75});
      }
    } else {
      
      model.periods.forEach((v,i)=>{
        const isSelected=selected===i;
        const tint=v.trend==="up" ? colors.accent : colors.ink;
        const amount=v.difference || "دادهٔ کافی در دسترس نیست";
        row(labels[i] + (isSelected ? "  ✓" : ""), amount + (v.percent ? "  •  "+v.percent : ""), {
          bg:isSelected?colors.canvas:colors.panel, size:17, height:60,
          color:tint, tap:()=>{ selected=isSelected?-1:i; render(); }
        });
        if(!isSelected)return;
        row("جزئیات "+labels[i], v.known?"بر اساس موجودی ثبت‌شده":"با فرض ثابت بودن موجودی امروز",{size:15});
        if(v.base)row("ارزش مبنا",v.base+"  •  "+v.date,{size:15});
        if(v.closeDates && v.closeDates!==v.date)row("تاریخ نرخ پایانی",v.closeDates,{size:15});
        plot(v.series,tint);
        if(v.flow){
          row("تغییر موجودی به نرخ بازار",v.flow,{size:15});
          row("اثر تغییر قیمت‌ها",v.market+(v.estimated?"  •  نرخ خرید برآوردی":""),{size:15});
        }
        if(!v.known)row("شروع ثبت موجودی • "+v.start,"مقایسه بر اساس مقدار امروز و نرخ گذشته است.",{height:62,size:14,color:colors.muted});
      });
    }
    row("تازه‌سازی نرخ‌ها", "", {size:15,icon:"refresh",color:colors.accent,tap:()=>refreshDashboard(true)});
    if (errors.length) row("جزئیات خطا", "", {color:colors.ink,tap:()=>navigate({kind:"errors",errors})});
    fitScreen();
    if (presented) table.reload();
  }
  function showChanges() {
    if (active && presented && screen.kind === "dashboard") render();
  }
  function startArchives() {
    const today = dayOf(Date.now());
    for (const [i,a] of assets.entries()) {
      if (!state.selectedAssets.includes(a.id) || cache[a.id]?.fetched === today || archiveJobs.has(a.id)) continue;
      if (!micros(state.amounts[i]) && !micros(state.book.opening[i]) && !state.book.changes.some(e=>e.id===a.id)) continue;
      archiveJobs.add(a.id);
      loadArchives(cache,[a.id],today).then(messages=>{
        if (!active) return;
        if (messages.length) archiveErrors.set(a.id,messages.join("\n"));
        else {
          archiveErrors.delete(a.id);
          files.writeString(historyPath, JSON.stringify(cache));
        }
      }).catch(e=>{archiveErrors.set(a.id,reason(e));}).finally(()=>{
        archiveJobs.delete(a.id);
        if (!archiveJobs.size) showChanges();
      });
    }
  }
  function stamp(ids) {
    const times=ids.map(id=>state.quotes[id]?.received).filter(Number.isFinite);
    if (!times.length) return "";
    return new Date(Math.min(...times)).toLocaleTimeString("fa-IR-u-nu-latn",{hour:"2-digit",minute:"2-digit"});
  }
  async function startRefresh(force) {
    if (fetching || !active) return;
    const ids=assets.map(asset=>asset.id);
    const now=Date.now();
    const recent=ids.every(id=>now-state.quotes[id]?.received < freshFor);
    const time=stamp(ids);
    if (!force && recent) {
      status="آخرین دریافت نرخ‌ها • "+time;
      showChanges();
      return;
    }
    fetching=true;
    status=time ? "نرخ ذخیره‌شده • "+time+"  |  در حال تازه‌سازی" : "در حال دریافت اولین نرخ‌ها…";
    showChanges();
    try {
      const fresh={quotes:{}};
      const failures=await refreshMarket(fresh);
      if (!active) return;
      state=read();
      Object.assign(state.quotes,fresh.quotes);
      for (const change of state.book.changes) {
        const q=fresh.quotes[change.id];
        if (waitingForRates.has(change.token) && q && Math.abs(q.received-change.time)<600000) {
          change.rate=q.rials;
          waitingForRates.delete(change.token);
        }
      }
      write(state);
      quoteErrors=failures;
      const time=stamp(ids);
      status=failures.length ? "بعضی نرخ‌ها تازه نشدند." : "آخرین دریافت نرخ‌ها • "+time;
    } catch (e) {
      quoteErrors=assets.map(a=>({id:a.id,message:a.name+" • "+reason(e)}));
      status="تازه‌سازی انجام نشد.";
    } finally {
      fetching=false;
    }
    showChanges();
  }

  function refreshDashboard(force) {
    if (fetching) return;
    // Give live prices priority over the larger historical downloads.
    startRefresh(force).then(()=>{
      if (active) startArchives();
    });
  }

  render();
  const dismissed = table.present(true);
  presented = true;
  refreshDashboard(false);
  await dismissed;
  stopColorMotion();
  stopTransition();
  presented = false;
  active = false;
}

try { await run(); }
catch (e) { await message("خطای باز کردن دارایی من", reason(e)); }
Script.complete();
