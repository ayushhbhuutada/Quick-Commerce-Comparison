// Decides which listings from different stores are the same product in the same pack size.
// Deliberately strict: a missed match is harmless, a wrong match would show a false "cheapest".
(function (root) {
  const UNIT = { kg: ['g', 1000], g: ['g', 1], gm: ['g', 1], gms: ['g', 1], gram: ['g', 1], grams: ['g', 1],
    l: ['ml', 1000], ltr: ['ml', 1000], litre: ['ml', 1000], litres: ['ml', 1000], liter: ['ml', 1000], ml: ['ml', 1], dozen: ['pc', 12],
    pc: ['pc', 1], pcs: ['pc', 1], piece: ['pc', 1], pieces: ['pc', 1], unit: ['pc', 1], units: ['pc', 1], n: ['pc', 1],
    roll: ['pc', 1], rolls: ['pc', 1], tablets: ['pc', 1], sachets: ['pc', 1], bags: ['pc', 1] };
  const U = Object.keys(UNIT).sort((a, b) => b.length - a.length).join('|');
  const N = '(\\d+(?:\\.\\d+)?)';
  const RE = {
    countFirst: new RegExp(`(\\d+)\\s*(?:pcs?|packs?|pieces?|units?)?\\s*[x×*]\\s*${N}\\s*(${U})\\b`, 'i'),
    countLast: new RegExp(`${N}\\s*(${U})\\s*[x×*]\\s*(\\d+)`, 'i'),
    weight: new RegExp(`${N}\\s*(kg|gms|gm|grams?|g|ltr|litres?|liter|l|ml)\\b`, 'i'),
    count: new RegExp(`${N}\\s*(${U})\\b`, 'i'),
    packOf: /(?:pack|set|combo) of (\d+)|(\d+)\s*-?\s*packs?\b/i,
  };
  const ALL_SIZES = new RegExp(`(\\d+\\s*[x×*]\\s*)?${N}\\s*(${U})\\b(\\s*[x×*]\\s*\\d+)?|(pack|set|combo) of \\d+|\\d+\\s*-?\\s*packs?\\b`, 'gi');

  // "2 x 500 g" -> { unit:'g', each:500, packs:2, total:1000 }; null when no size is stated.
  function parseSize(s) {
    s = String(s || '').replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/,/g, ' ');
    if (/\d\s*[a-z]*\s*\+\s*\d/i.test(s)) return null; // "250 g + 50 g free": no single size to compare
    let m, each, unit, packs = 1;
    if ((m = s.match(RE.countFirst))) { packs = +m[1]; each = +m[2]; unit = m[3]; }
    else if ((m = s.match(RE.countLast))) { each = +m[1]; unit = m[2]; packs = +m[3]; }
    else if ((m = s.match(RE.weight) || s.match(RE.count))) {
      each = +m[1]; unit = m[2];
      const p = s.match(RE.packOf);
      if (p) packs = +(p[1] || p[2]);
    } else return null;
    const [base, factor] = UNIT[unit.toLowerCase()];
    each = Math.round(each * factor * 1000) / 1000;
    return each > 0 && packs > 0 ? { unit: base, each, packs, total: each * packs } : null;
  }
  const sizeOf = (p) => parseSize(p.size) || parseSize(p.name);

  const NOISE = new Set('the and with of for in a fresh pouch packet pack box carton combo new'.split(' '));
  // If only one listing mentions one of these, it is a different product.
  const DISTINCT = new Set(('diet zero sugarless unsweetened free no less lite light unsalted organic decaf brown double toned cream skimmed slim cow buffalo ' +
    'masala chocolate vanilla strawberry mango orange lemon lime mint garlic onion tomato cheese spicy sweet salted peri ' +
    'refill kid baby men women black green white red blue yellow gold dark classic multigrain wheat atta oats').split(' '));
  const norm = (w) => w.replace(/(.)\1+/g, '$1').replace(/(?<=\w{3})s$/, '');
  const DISTINCT_N = new Set([...DISTINCT].map(norm)), NOISE_N = new Set([...NOISE].map(norm));
  const tokens = (p) => {
    const brand = p.brand && !p.name.toLowerCase().includes(p.brand.toLowerCase()) ? p.brand + ' ' : '';
    const t = (brand + p.name).replace(ALL_SIZES, ' ').toLowerCase().replace(/['’]/g, '').replace(/&/g, ' ')
      .split(/[^a-z0-9]+/).filter(Boolean).map(norm);
    return new Set(t.filter((w) => !NOISE_N.has(w)));
  };

  // 0 = different product, 1 = same words, in between = same but one name is more detailed.
  function similarity(a, b) {
    const sa = sizeOf(a), sb = sizeOf(b);
    // "Pack of 2" in the name but not in the size: unclear what the size covers, so don't compare.
    if ([[a, sa], [b, sb]].some(([p, s]) => s && s.packs === 1 && /(pack|set|combo) of ([2-9]|\d\d)/i.test(p.name))) return 0;
    if (!sa || !sb || sa.unit !== sb.unit || sa.packs !== sb.packs || Math.abs(sa.each - sb.each) > sa.each * 0.01) return 0;
    const ta = tokens(a), tb = tokens(b);
    const onlyA = [...ta].filter((w) => !tb.has(w)), onlyB = [...tb].filter((w) => !ta.has(w));
    if (onlyA.length && onlyB.length) return 0;
    const extra = onlyA.concat(onlyB);
    if (extra.some((w) => DISTINCT_N.has(w) || /\d/.test(w))) return 0;
    const score = Math.min(ta.size, tb.size) / Math.max(ta.size, tb.size, 1);
    return ta.size && score >= 0.75 ? score : 0;
  }

  function unitPrice(p) {
    const s = sizeOf(p);
    if (!s) return null;
    return s.unit === 'pc' ? { value: p.price / s.total, per: 'pc' } : { value: (p.price / s.total) * 100, per: '100 ' + s.unit };
  }

  // products: flat list in display order. Returns groups with at most one offer per store, cheapest first.
  function group(products) {
    const groups = [];
    for (const p of products) {
      // The same product listed twice by one store: keep the one you would buy.
      const twin = groups.flatMap((g) => g.map((o, i) => ({ g, i, o }))).find(({ o }) => o.store === p.store && similarity(o, p) === 1);
      if (twin) {
        if (p.inStock > twin.o.inStock || (p.inStock === twin.o.inStock && p.price < twin.o.price)) twin.g[twin.i] = p;
        continue;
      }
      let best = null, bestScore = 0;
      for (const g of groups) {
        if (g.some((o) => o.store === p.store)) continue;
        const scores = g.map((o) => similarity(o, p));
        const low = Math.min(...scores);
        if (low > bestScore) { best = g; bestScore = low; }
      }
      if (best) best.push(p); else groups.push([p]);
    }
    return groups.map((g) => {
      const offers = [...g].sort((a, b) => (b.inStock - a.inStock) || a.price - b.price);
      const live = offers.filter((o) => o.inStock);
      const exact = g.every((a) => g.every((b) => a === b || similarity(a, b) === 1));
      return { key: g.map((o) => o.store + ':' + o.id).sort().join('|'), name: g[0].name, size: g[0].size, image: (g.find((o) => o.image) || {}).image || null,
        offers, exact, best: live.length ? live[0].price : null, saving: live.length > 1 ? live[live.length - 1].price - live[0].price : 0 };
    });
  }

  // lines: [{ qty, offers }]; fees: { storeId: rupees or null }. Complete baskets first, then lowest total.
  function basketTotals(lines, fees, stores) {
    return stores.map((store) => {
      let items = 0, found = 0; const missing = [];
      for (const l of lines) {
        const o = l.offers.find((x) => x.store === store && x.inStock);
        if (o) { items += o.price * l.qty; found++; } else missing.push(l.name);
      }
      const fee = fees[store] ?? null;
      return { store, items, found, missing, fee, total: items + (fee || 0) };
    }).filter((t) => t.found).sort((a, b) => a.missing.length - b.missing.length || a.total - b.total);
  }

  const api = { parseSize, similarity, unitPrice, group, basketTotals };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Match = api;
})(this);
