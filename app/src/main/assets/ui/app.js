'use strict';
const q = encodeURIComponent;
const STORES = [
  { id: 'zepto', name: 'Zepto', color: '#7b1fa2', home: 'https://www.zepto.com/', search: (s) => `https://www.zepto.com/search?query=${q(s)}` },
  { id: 'blinkit', name: 'Blinkit', color: '#e5b800', home: 'https://blinkit.com/', search: (s) => `https://blinkit.com/s/?q=${q(s)}` },
  { id: 'instamart', name: 'Instamart', color: '#f26b1d', home: 'https://www.swiggy.com/instamart', search: (s) => `https://www.swiggy.com/instamart/search?custom_back=true&query=${q(s)}` },
  { id: 'amazon', name: 'Amazon Now', color: '#146eb4', home: 'https://www.amazon.in/', search: (s) => `https://www.amazon.in/s?k=${q(s)}&i=nowstore` },
  { id: 'flipkart', name: 'Flipkart Minutes', color: '#d6006c', home: 'https://www.flipkart.com/flipkart-minutes-store?marketplace=HYPERLOCAL', search: (s) => `https://www.flipkart.com/search?q=${q(s)}&marketplace=HYPERLOCAL` },
];
const byId = Object.fromEntries(STORES.map((s) => [s.id, s]));
const STATUS = { location: 'Set address', blocked: 'Needs you', wrongstore: 'Not showing', timeout: 'No reply', empty: 'None found' };
const HELP = {
  location: 'needs your delivery address. Tap to open it, set the address, then tap Done.',
  blocked: 'wants to check you are a person. Tap to open it, complete the check, then tap Done.',
  wrongstore: 'showed its normal-delivery catalogue instead of quick delivery, so those prices are left out. Open it and check that quick delivery serves your address.',
  timeout: 'did not show any prices in time. Tap to open it and see what it is asking for.',
};
HELP.empty = 'found nothing for this search. If that looks wrong, tap to check your address there.';
const WAIT = 25000, POLL = 700;
const PATIENCE = 12000; // headers say "select location" before slow pages finish, so don't believe it sooner
const AT_ONCE = 2; // store pages open together; more than this is too heavy for a 4 GB phone
const $ = (id) => document.getElementById(id);
const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter((k) => k != null && k !== false)); return e; };
const btn = (cls, label, fn, aria) => { const b = el('button', cls, label); b.type = 'button'; b.onclick = fn; if (aria) b.setAttribute('aria-label', aria); return b; };
const rs = (n) => '₹' + (Number.isInteger(n) ? n : n.toFixed(2));
const dot = (s) => { const d = el('span', 'dot'); d.style.background = byId[s].color; return d; };
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

const state = { run: 0, query: '', stores: {}, products: {}, at: {}, reports: {}, places: {}, basket: load('basket', []), fees: load('fees', {}), recent: load('recent', []) };

// --- talking to the phone: native code answers reads through window.onRead(token, json)
const waiting = new Map(); let token = 0;
window.onRead = (t, json) => { const f = waiting.get(t); waiting.delete(t); if (f) { let r = null; try { r = JSON.parse(json); } catch { /* page not ready */ } f(r || { status: 'loading', products: [] }); } };
const ask = (fn, store) => new Promise((ok) => { const t = ++token; waiting.set(t, ok); setTimeout(() => window.onRead(t, null), 4000); window.Android[fn](store, t); });
const read = (store) => ask('read', store);
function shareReport() {
  const parts = [`SastaCart report. Search: ${state.query}`];
  for (const s of STORES) parts.push(`\n## ${s.name} (${state.stores[s.id]})\n${JSON.stringify(state.reports[s.id], null, 1)}`);
  window.Android.share(parts.join('\n'));
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function searchStore(store, query, run) {
  window.Android.load(store.id, store.search(query));
  const end = Date.now() + WAIT; let last = { status: 'loading', products: [] }, steady = 0, count = -1;
  while (Date.now() < end) {
    await sleep(POLL);
    if (run !== state.run) return;
    const r = await read(store.id);
    if (run !== state.run) return;
    steady = r.status === last.status && r.products.length === count ? steady + 1 : 0;
    last = r; count = r.products.length;
    if (r.status === 'ok' && steady >= 1) break;
    if (r.status !== 'loading' && r.status !== 'ok' && steady >= 3 && Date.now() > end - WAIT + PATIENCE) break;
  }
  const report = await ask('report', store.id);
  if (run !== state.run) return;
  state.reports[store.id] = report;
  window.Android.close(store.id); // free its memory; sign-in and address are kept
  const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 2);
  const hits = last.products.filter((p) => words.some((w) => (p.name + ' ' + p.brand).toLowerCase().includes(w.replace(/s$/, ''))));
  state.products[store.id] = hits.length ? hits : last.products;
  state.stores[store.id] = last.status === 'loading' ? 'timeout' : last.status;
  state.at[store.id] = Date.now();
  state.places[store.id] = last.place || null;
  refreshBasket();
  // Kept so the comparison is still there if Android closes the app while you are in a store's app.
  if (!STORES.some((s) => state.stores[s.id] === 'busy')) save('last', { query, products: state.products, stores: state.stores, at: state.at, places: state.places, reports: state.reports });
  render();
}

// Abandons any search in progress and closes its pages.
function stopSearch() {
  if (window.Android) STORES.forEach((s) => window.Android.close(s.id));
  return ++state.run;
}

function search(query) {
  query = query.trim();
  if (!query) return;
  if (!window.Android) { $('notice').replaceChildren(el('div', 'note', 'Live prices work only inside the Android app.')); return; }
  const run = stopSearch();
  Object.assign(state, { query, products: {}, at: {}, reports: {}, places: {}, stores: Object.fromEntries(STORES.map((s) => [s.id, 'busy'])) });
  state.recent = [query, ...state.recent.filter((r) => r.toLowerCase() !== query.toLowerCase())].slice(0, 8);
  save('recent', state.recent);
  $('q').value = query; $('q').blur(); tab('search'); render(); scrollTo(0, 0);
  const queue = [...STORES];
  const worker = async () => { while (queue.length && run === state.run) await searchStore(queue.shift(), query, run); };
  for (let i = 0; i < AT_ONCE; i++) worker();
}

// --- basket
const inBasket = (g) => state.basket.find((l) => l.offers.some((o) => g.offers.some((x) => x.store === o.store && x.id === o.id)));
function toggleBasket(g) {
  const line = inBasket(g);
  if (line) state.basket = state.basket.filter((l) => l !== line);
  else state.basket.push({ name: g.name, size: g.size, qty: 1, offers: g.offers.map((o) => ({ ...o, at: state.at[o.store] })) });
  save('basket', state.basket); render();
}
// Products in display order, taking turns between stores so every store's best matches come first.
function found() {
  const lists = STORES.map((s) => state.products[s.id] || []), flat = [];
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) if (l[i]) flat.push(l[i]);
  return flat;
}
// Brings basket items up to date with the current search, including stores that answered after Add was tapped.
function refreshBasket() {
  const all = found(), groups = Match.group(all);
  for (const l of state.basket) {
    for (const o of l.offers) {
      const p = all.find((x) => x.store === o.store && x.id === o.id);
      if (p) Object.assign(o, p, { at: state.at[p.store] });
    }
    const g = groups.find((x) => x.offers.some((o) => l.offers.some((y) => y.store === o.store && y.id === o.id)));
    if (g) for (const o of g.offers) if (!l.offers.some((y) => y.store === o.store)) l.offers.push({ ...o, at: state.at[o.store] });
  }
  save('basket', state.basket);
}
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
const order = (store, url, name) => window.Android && window.Android.order(store, url || byId[store].search(name));
const openStore = (s) => window.Android && window.Android.show(s.id, state.query ? s.search(state.query) : s.home);

// --- drawing
function renderStores() {
  $('stores').replaceChildren(...STORES.map((s) => {
    const st = state.stores[s.id], n = (state.products[s.id] || []).length;
    const label = !st ? 'Open' : st === 'busy' ? 'Checking…' : st === 'ok' ? `${n} found` : STATUS[st];
    return btn('chip' + (st === 'busy' ? ' busy' : HELP[st] ? ' act' : ''), '', () => openStore(s), `${s.name}: ${label}. Open store`);
  }));
  [...$('stores').children].forEach((c, i) => {
    const s = STORES[i]; c.append(dot(s.id), s.name, el('small', '', c.getAttribute('aria-label').split(': ')[1].split('. ')[0]));
  });
}
function offerRow(o, g) {
  const win = o.inStock && o.price === g.best && g.offers.length > 1, u = Match.unitPrice(o);
  const sub = [!o.inStock && 'Out of stock', u && `${rs(Math.round(u.value * 100) / 100)}/${u.per}`, !g.exact && o.name !== g.name && o.name].filter(Boolean).join(' · ');
  return el('div', 'offer' + (win ? ' win' : '') + (o.inStock ? '' : ' out'),
    el('div', '', el('div', 'who', dot(o.store), byId[o.store].name), el('p', 'sub', sub)),
    el('div', 'price', o.mrp && el('s', '', rs(o.mrp)), el('b', '', rs(o.price))),
    btn('order', o.inStock ? 'Order' : 'View', () => order(o.store, o.url, o.name), `Order ${o.name} on ${byId[o.store].name}`));
}
function card(g) {
  const img = el('img', 'pic'); img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer'; if (g.image) img.src = g.image; else img.hidden = true;
  img.onerror = () => { img.hidden = true; };
  const added = !!inBasket(g);
  const sub = el('p', 'sub', g.size || 'Size not stated'); if (g.saving) sub.append(' · ', el('span', 'save', `Save ${rs(Math.round(g.saving * 100) / 100)}`));
  return el('article', 'card',
    el('div', 'head', img, el('div', '', el('h3', '', g.name), sub, !g.exact && el('p', 'sub', 'Names differ slightly. Check before ordering.')),
      btn('add' + (added ? ' in' : ''), added ? 'Added' : 'Add', () => toggleBasket(g), (added ? 'Remove from basket: ' : 'Add to basket: ') + g.name)),
    ...g.offers.map((o) => offerRow(o, g)));
}
function renderSearch() {
  const busy = STORES.filter((s) => state.stores[s.id] === 'busy').length;
  const notes = STORES.filter((s) => HELP[state.stores[s.id]]).map((s) => { const b = btn('note', `${s.name} ${HELP[state.stores[s.id]]}`, () => openStore(s)); b.style.cssText = 'display:block;width:100%;text-align:left'; return b; });
  $('notice').replaceChildren(...notes);
  if (!state.query) {
    const recent = state.recent.length ? [el('h2', '', 'Recent searches'), el('div', 'panel', ...state.recent.map((r) => el('div', 'row', btn('link', r, () => search(r)))))] : [];
    $('results').replaceChildren(el('div', 'panel', el('h2', '', 'Set the same address in every store'),
      el('p', '', 'Prices depend on where you live. Open each store once, sign in if you like, and choose your delivery address. The app remembers it.'),
      ...STORES.map((s) => el('div', 'row', el('div', 'who', dot(s.id), s.name), btn('link', 'Open', () => openStore(s), `Open ${s.name}`)))), ...recent);
    $('bar').hidden = true; return;
  }
  const groups = Match.group(found()), sort = $('sort').value;
  const unit = (g) => Math.min(...g.offers.filter((o) => o.inStock).map((o) => { const u = Match.unitPrice(o); return u && u.per !== 'pc' ? u.value : Infinity; }));
  const cmp = (a, b) => (a === b ? 0 : a - b);
  if (sort === 'price') groups.sort((a, b) => cmp(a.best ?? Infinity, b.best ?? Infinity));
  if (sort === 'unit') groups.sort((a, b) => cmp(unit(a), unit(b)));
  if (sort === 'saving') groups.sort((a, b) => b.saving - a.saving);
  const many = groups.filter((g) => g.offers.length > 1), one = groups.filter((g) => g.offers.length === 1);
  $('bar').hidden = !groups.length;
  $('count').textContent = busy ? `Checking ${busy} more ${busy === 1 ? 'store' : 'stores'}…` : `${many.length} compared · checked ${ago(Math.min(...Object.values(state.at)))}`;
  const out = STORES.filter((s) => state.places[s.id]).map((s) => el('p', 'sub', `${s.name} prices are for ${state.places[s.id]}`)).concat(many.map(card));
  if (one.length) out.push(el('h2', '', 'Found in one store only'), ...one.map(card));
  if (!groups.length) out.push(el('p', 'empty', busy ? 'Checking prices in all five stores…' : `No prices found for “${state.query}”.`));
  if (!busy) out.push(el('div', 'foot', el('p', 'sub', 'Prices wrong or missing?'), btn('link', 'Share report', shareReport)));
  $('results').replaceChildren(...out);
}
function renderBasket() {
  const v = $('view-basket'), n = state.basket.length;
  $('badge').hidden = !n; $('badge').textContent = n;
  if (!n) { v.replaceChildren(el('p', 'empty', 'Your basket is empty. Add products from Search to see which store is cheapest for the whole order.')); return; }
  const change = (l, d) => { l.qty += d; if (l.qty < 1) state.basket = state.basket.filter((x) => x !== l); save('basket', state.basket); render(); };
  const totals = Match.basketTotals(state.basket, state.fees, STORES.map((s) => s.id));
  const full = totals.filter((t) => !t.missing.length);
  const top = full[0] && `${byId[full[0].store].name}`, sum = full[0] && rs(Math.round(full[0].total * 100) / 100);
  const heading = !full.length ? 'No single store has everything' : full.length === 1 ? `Only ${top} has everything: ${sum}`
    : `${top} is cheapest${full.some((t) => t.fee == null) ? ' before fees' : ''}: ${sum}`;
  v.replaceChildren(
    el('div', 'panel', el('h2', '', 'Items'), ...state.basket.map((l) => el('div', 'row',
      el('div', '', el('div', '', l.name), el('p', 'sub', `${l.size ? l.size + ' · ' : ''}oldest price: ${ago(Math.min(...l.offers.map((o) => o.at || 0)))}`), btn('link', 'Check again', () => search(l.name))),
      el('div', 'qty', btn('', '−', () => change(l, -1), `One less ${l.name}`), el('span', '', String(l.qty)), btn('', '+', () => change(l, 1), `One more ${l.name}`))))),
    el('div', 'panel', el('h2', '', heading),
      el('p', '', 'Delivery and handling fees are not read automatically. Enter what each app charges you to include them.'),
      ...totals.map((t) => {
        const fee = el('input', 'fee'); fee.type = 'number'; fee.min = 0; fee.inputMode = 'decimal'; fee.placeholder = 'Fees ₹'; fee.value = t.fee ?? ''; fee.setAttribute('aria-label', `${byId[t.store].name} fees in rupees`);
        fee.onchange = () => { const x = parseFloat(fee.value); state.fees[t.store] = x >= 0 ? x : null; save('fees', state.fees); render(); };
        return el('div', 'row', el('div', '', el('div', 'who', dot(t.store), byId[t.store].name), el('p', 'sub', (t.missing.length ? `Missing ${t.missing.length} of ${n}: ${t.missing.join(', ')}` : 'Has everything') + (t.fee == null ? ' · fees not added' : ''))), fee, el('b', '', rs(Math.round(t.total * 100) / 100)));
      })));
}
function render() { renderStores(); renderSearch(); renderBasket(); }
function tab(name) {
  for (const t of ['search', 'basket']) { $('view-' + t).hidden = t !== name; if (t === name) $('tab-' + t).setAttribute('aria-current', 'page'); else $('tab-' + t).removeAttribute('aria-current'); }
}
// Keep "checked … ago" honest while the app stays open.
const refreshAge = () => { const busy = Object.values(state.stores).includes('busy'); if (!busy && !document.hidden) { if (state.query) renderSearch(); if (!$('view-basket').hidden && !document.activeElement.matches('input')) renderBasket(); } };
setInterval(refreshAge, 60000);
document.addEventListener('visibilitychange', refreshAge);
// Called when the person taps Done in a store: try that store again if it had needed them.
window.onStoreClosed = (id) => { if (!state.query || !HELP[state.stores[id]]) return; state.stores[id] = 'busy'; render(); searchStore(byId[id], state.query, state.run); };
// Android back button: returns true when the app handled it.
window.onBack = () => { if (!$('view-basket').hidden) { tab('search'); return true; } if (state.query) { stopSearch(); state.query = ''; state.stores = {}; save('last', null); $('q').value = ''; render(); return true; } return false; };
$('form').onsubmit = (e) => { e.preventDefault(); search($('q').value); };
$('sort').onchange = renderSearch;
const last = load('last', null);
if (last && Date.now() - Math.max(...Object.values(last.at)) < 2 * 3600e3) { Object.assign(state, last); $('q').value = last.query; }
$('tab-search').onclick = () => tab('search');
$('tab-basket').onclick = () => { renderBasket(); tab('basket'); scrollTo(0, 0); };
render();
