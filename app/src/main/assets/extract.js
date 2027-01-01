// Evaluated inside a store page. Defines __qcRead(storeId), which returns what the page shows now:
// { status: 'ok'|'loading'|'location'|'blocked'|'empty'|'wrongstore', products: [...] }
// Safety rule: a price is only reported if the same figure is visible on the page.
(() => {
  const num = (v) => {
    if (v == null || v === '') return null;
    const n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[^\d.]/g, ''));
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const text = (v) => (v == null ? '' : typeof v === 'object' ? text(v.text) : String(v)).trim();
  const units = (m) => (m == null ? null : typeof m === 'object' ? num(Number(m.units || 0) + Number(m.nanos || 0) / 1e9) : num(m));
  const walk = (node, visit, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 40) return;
    if (!Array.isArray(node)) visit(node);
    for (const k in node) walk(node[k], visit, depth + 1);
  };
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'p';

  // One reader per store: given any object in the page's JSON, return product(s) or nothing.
  const readers = {
    blinkit(o) {
      const c = o.cart_item;
      if (c && c.product_name) {
        return { id: c.product_id, name: text(c.product_name), brand: text(c.brand), size: text(c.unit),
          price: num(c.price), mrp: num(c.mrp), image: c.image_url, inStock: c.inventory !== 0,
          url: `https://blinkit.com/prn/${slug(text(c.product_name))}/prid/${c.product_id}` };
      }
    },
    zepto(o) {
      const v = o.productVariant, p = o.product;
      if (!v || !p || !p.name) return;
      const paise = num(o.discountedSellingPrice) || num(o.sellingPrice);
      const path = v.images && v.images[0] && v.images[0].path;
      return { id: v.id, name: text(p.name), brand: text(p.brand), size: text(v.formattedPacksize) || [v.packsize, v.unitOfMeasure].filter(Boolean).join(' ').toLowerCase(),
        price: paise && paise / 100, mrp: num(o.mrp) && num(o.mrp) / 100,
        image: path && (/^https/.test(path) ? path : `https://cdn.zeptonow.com/production/${path}`),
        inStock: !(o.outOfStock || o.availableQuantity === 0),
        url: `https://www.zepto.com/pn/${slug(text(p.name))}/pvid/${v.id}` };
    },
    instamart(o) {
      if (!Array.isArray(o.variations)) return;
      return o.variations.filter((v) => v && v.price).map((v) => ({
        id: v.skuId || v.spinId, name: text(v.displayName || o.displayName), brand: text(v.brandName || o.brand),
        size: text(v.quantityDescription), price: units(v.price.offerPrice) || units(v.price.mrp), mrp: units(v.price.mrp),
        image: v.imageIds && v.imageIds[0] && `https://media-assets.swiggy.com/swiggy/image/upload/w_200/${v.imageIds[0]}`,
        inStock: !(v.inventory && v.inventory.inStock === false),
        url: o.productId && `https://www.swiggy.com/instamart/item/${o.productId}` }));
    },
    flipkart(o) {
      if (!o.titles || !o.titles.title || !o.pricing) return;
      const p = o.pricing, img = o.media && o.media.images && o.media.images[0] && o.media.images[0].url;
      return { id: o.id || o.itemId || o.baseUrl, name: text(o.titles.title), brand: text(o.productBrand), size: text(o.titles.subtitle),
        price: num(p.finalPrice && (p.finalPrice.decimalValue || p.finalPrice.value)), mrp: num(p.mrp && (p.mrp.decimalValue || p.mrp.value)),
        image: img && img.replace('{@width}', 200).replace('{@height}', 200).replace('{@quality}', 70),
        inStock: !(o.availability && /OUT|UNAVAIL/i.test(o.availability.displayState || '')),
        url: o.baseUrl && new URL(o.baseUrl, 'https://www.flipkart.com').href };
    },
  };

  const fromJson = (store) => {
    const read = readers[store];
    if (!read) return [];
    const sources = [...(window.__qcJson || [])];
    document.querySelectorAll('script[type="application/json"]').forEach((s) => sources.push(s.textContent));
    const find = (root) => {
      const list = [];
      walk(root, (o) => { try { const p = read(o); if (p) list.push(...[].concat(p)); } catch { /* skip one bad record */ } });
      return list;
    };
    // This runs about once a second, so each response is parsed only the first time it is seen.
    const known = (window.__qcKnown = window.__qcKnown || new Map());
    const out = [];
    for (const s of sources) {
      if (!known.has(s)) { let list = []; try { list = find(JSON.parse(s)); } catch { /* not JSON */ } known.set(s, list); }
      out.push(...known.get(s));
    }
    for (const s of known.keys()) if (!sources.includes(s)) known.delete(s);
    if (window.__INITIAL_STATE__) out.push(...find(window.__INITIAL_STATE__));
    return out;
  };

  const amazonCards = () => [...document.querySelectorAll('[data-asin]')].map((el) => {
    const asin = el.getAttribute('data-asin');
    const price = el.querySelector('.a-price:not(.a-text-price) .a-offscreen');
    const title = el.querySelector('h2');
    if (!asin || !price || !title) return null;
    const mrp = el.querySelector('.a-price.a-text-price .a-offscreen'), img = el.querySelector('img');
    const a = el.querySelector('a[href*="/dp/"]');
    return { id: asin, name: title.textContent.trim(), brand: '', size: '', price: num(price.textContent),
      mrp: mrp && num(mrp.textContent), image: img && img.src, url: a && a.href,
      inStock: !/currently unavailable|out of stock/i.test(el.innerText) };
  }).filter(Boolean);

  // Fallback when a store changes its data format: read the product tiles as drawn on screen.
  const SIZE = /\d+(\.\d+)?\s*(kg|g|gm|gms|l|ltr|litre|ml|pcs?|pieces?|units?|packs?)\b/i;
  const NOISE = /₹|\boff\b|^add$|\bmins?\b|^[\d.,()k\s+]+$|notify|out of stock|sold out|^ad$|sponsored|bestseller/i;
  const struck = (el) => {
    for (let e = el, i = 0; e && i < 3; e = e.parentElement, i++) if (getComputedStyle(e).textDecorationLine.includes('line-through')) return true;
    return false;
  };
  const fromTiles = () => {
    const tiles = new Set();
    for (const el of document.querySelectorAll('body *')) {
      if (el.childElementCount || !/^₹\s?[\d,]+(\.\d+)?$/.test(el.textContent.trim())) continue;
      for (let e = el.parentElement, i = 0; e && e !== document.body && i < 8; e = e.parentElement, i++) {
        const lines = (e.innerText || '').split('\n').map((s) => s.trim());
        if (e.querySelector('img') && lines.some((l) => l.length > 5 && !NOISE.test(l))) { tiles.add(e); break; }
      }
    }
    return [...tiles].map((e) => {
      const prices = [...e.querySelectorAll('*')].filter((x) => !x.childElementCount && /^₹\s?[\d,]+(\.\d+)?$/.test(x.textContent.trim()));
      // More than one product in here: name and price could belong to different items.
      const adds = [...e.querySelectorAll('*')].filter((x) => !x.childElementCount && /^add$/i.test(x.textContent.trim()));
      if (prices.length > 2 || adds.length > 1 || prices.filter((x) => !struck(x)).length > 1) return null;
      const sell = prices.find((x) => !struck(x)), old = prices.find(struck);
      const lines = e.innerText.split('\n').map((s) => s.trim()).filter((l) => l && !NOISE.test(l));
      const size = lines.find((l) => SIZE.test(l) && l.length < 25) || '';
      const name = lines.filter((l) => l !== size).sort((a, b) => b.length - a.length)[0];
      const a = e.closest('a[href]') || e.querySelector('a[href]'), img = e.querySelector('img');
      return sell && name && { id: (a && a.href) || name + size, name, brand: '', size, price: num(sell.textContent), mrp: old && num(old.textContent),
        image: img && img.src, url: a && a.href, inStock: !/out of stock|sold out|notify me/i.test(e.innerText) };
    }).filter(Boolean);
  };

  // Amazon and Flipkart also sell with normal delivery; only accept links that belong to the quick service.
  const quickOnly = { amazon: /almBrandId=/i, flipkart: /marketplace=HYPERLOCAL/i };

  window.__qcRead = (store) => {
    if (window.__qcStale || !document.body) return { status: 'loading', products: [] };
    const page = document.body.innerText || '';
    const shown = new Set([...page.matchAll(/₹\s*([\d,]+(?:\.\d+)?)/g)].map((m) => num(m[1])));
    const clean = (list) => {
      const seen = new Set();
      return list.filter((p) => {
        if (!p.name || !p.price || !shown.has(p.price) || seen.has(String(p.id))) return false;
        seen.add(String(p.id));
        return true;
      }).map((p) => ({ ...p, id: String(p.id), store, mrp: p.mrp > p.price ? p.mrp : null,
        image: /^https:/.test(p.image || '') ? p.image : null, url: /^https:/.test(p.url || '') ? p.url : null }));
    };
    let products = clean(store === 'amazon' ? amazonCards() : fromJson(store));
    if (!products.length && store !== 'amazon') products = clean(fromTiles());
    if (products.length && quickOnly[store]) {
      const quick = products.filter((p) => quickOnly[store].test(p.url || ''));
      if (!quick.length) return { status: 'wrongstore', products: [] };
      products = quick;
    }
    if (products.length) {
      const place = store === 'amazon' && page.match(/Deliver(?:ing)? to ([^\n]{3,40}?)(?: - |\n|$)/);
      return { status: 'ok', products: products.slice(0, 40), place: place ? place[1].trim() : null };
    }
    if (/captcha|are you a human|unusual traffic|access denied|request blocked|enter the characters you see/i.test(page.slice(0, 3000))) return { status: 'blocked', products: [] };
    if (/(select|enter|set|detect|use|share|provide|choose)[\w\s]{0,20}(location|address|pin ?code)/i.test(page)) return { status: 'location', products: [] };
    if (/no (results|products|items)( were)? found|no results for|couldn.t find|nothing found/i.test(page)) return { status: 'empty', products: [] };
    return { status: 'loading', products: [] };
  };

  // For "Share report": how the page is built, around its first prices. No page text beyond that.
  window.__qcReport = (store) => {
    const r = window.__qcRead(store), json = window.__qcJson || [];
    const near = (s, re) => { const i = s.search(re); return i < 0 ? '' : s.slice(Math.max(0, i - 500), i + 700); };
    const price = [...document.querySelectorAll('body *')].find((e) => !e.childElementCount && /₹\s?\d/.test(e.textContent));
    let tile = price; for (let i = 0; tile && i < 5 && tile.parentElement; i++) tile = tile.parentElement;
    return { status: r.status, found: r.products.length, page: location.origin + location.pathname, title: document.title, json: json.length,
      data: near(json.find((j) => /(offer|sell|final|normal)[a-z_]*price|cart_item/i.test(j)) || '', /(offer|sell|final|normal)[a-z_]*price|cart_item/i),
      tile: tile ? tile.outerHTML.slice(0, 1800) : '' };
  };
})();
