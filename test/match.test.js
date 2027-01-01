const test = require('node:test');
const assert = require('node:assert');
const M = require('../app/src/main/assets/ui/match.js');
const p = (store, name, size, price, extra = {}) => ({ store, id: store + name + size, name, size, price, brand: '', inStock: true, ...extra });

test('sizes are understood in every common format', () => {
  const t = (s) => { const r = M.parseSize(s); return r && [r.unit, r.each, r.packs]; };
  assert.deepEqual(t('500 ml'), ['ml', 500, 1]);
  assert.deepEqual(t('1 L'), ['ml', 1000, 1]);
  assert.deepEqual(t('1 pack (500 g)'), ['g', 500, 1]);
  assert.deepEqual(t('2 x 100 g'), ['g', 100, 2]);
  assert.deepEqual(t('100 g x 2'), ['g', 100, 2]);
  assert.deepEqual(t('70 g (Pack of 4)'), ['g', 70, 4]);
  assert.deepEqual(t('1.5 kg'), ['g', 1500, 1]);
  assert.deepEqual(t('6 pcs'), ['pc', 6, 1]);
  assert.deepEqual(t('1,000 ml'), ['ml', 1000, 1]);
  assert.deepEqual(t('1 dozen'), ['pc', 12, 1]);
  assert.equal(t('250g + 50g free'), null);
  assert.equal(t('1 pack'), null);
  assert.equal(t(''), null);
});
test('same product with different wording is matched', () => {
  assert.ok(M.similarity(p('a', 'Amul Taaza Toned Fresh Milk', '500 ml', 1), p('b', 'Amul Taaza Toned Milk Pouch', '500 ml', 1)));
  assert.ok(M.similarity(p('a', 'Amul Taaza Toned Milk, 1 L Pouch', '', 1), p('b', 'Amul Taza Toned Milk', '1 ltr', 1)));
  assert.ok(M.similarity(p('a', 'Taaza Toned Milk', '1 L', 1, { brand: 'Amul' }), p('b', 'Amul Taaza Toned Milk', '1 L', 1)));
});
test('one-word produce is matched', () => assert.equal(M.similarity(p('a', 'Onion', '1 kg', 1), p('b', 'Fresh Onion', '1 kg', 1)), 1));
test('a store listing the same product twice is compared at its cheaper price', () => {
  const g = M.group([p('a', 'Amul Milk', '500 ml', 30), p('b', 'Amul Milk', '500 ml', 28), p('a', 'Amul Milk', '500 ml', 25)]);
  assert.deepEqual(g.map((x) => x.offers.map((o) => o.store + o.price)), [['a25', 'b28']]);
});
test('different products are never matched', () => {
  const no = (a, b, sa = '100 g', sb = sa) => assert.equal(M.similarity(p('a', a, sa, 1), p('b', b, sb, 1)), 0, a + ' / ' + b);
  no('Maggi 2-Minute Masala Noodles', 'Maggi 2-Minute Atta Noodles');
  no('Maggi 2-Minute Noodles', 'Maggi 2-Minute Masala Noodles');
  no('Coca Cola Soft Drink', 'Coca Cola Zero Sugar Soft Drink', '750 ml');
  no('Amul Toned Milk', 'Amul Double Toned Milk', '500 ml');
  no('Amul Butter', 'Amul Unsalted Butter');
  no('Amul Taaza Toned Milk', 'Amul Taaza Toned Milk', '500 ml', '1 L');
  no('Amul Butter', 'Amul Butter', '200 g', '2 x 100 g');
  no('Amul Butter', 'Amul Butter', '', '');
  no('Surf Excel Easy Wash Detergent Powder', 'Surf Excel Detergent Powder', '1 kg');
  no('Fortune Sunflower Oil', 'Fortune Oil', '1 L');
  no('Maggi Noodles (Pack of 2)', 'Maggi Noodles', '70 g');
  no('Coca Cola Can', 'Coca Cola Bottle', '300 ml');
});
test('groups hold one offer per store, cheapest in-stock first', () => {
  const g = M.group([p('a', 'Amul Butter', '100 g', 62), p('b', 'Amul Butter', '100 g', 58), p('c', 'Amul Butter', '100 g', 50, { inStock: false }), p('b', 'Amul Butter', '500 g', 285)]);
  assert.equal(g.length, 2);
  assert.deepEqual(g[0].offers.map((o) => o.store), ['b', 'a', 'c']);
  assert.equal(g[0].best, 58);
  assert.equal(g[0].saving, 4);
});
test('unit price', () => {
  assert.equal(M.unitPrice(p('a', 'X', '500 ml', 30)).value, 6);
  assert.equal(M.unitPrice(p('a', 'X', '6 pcs', 60)).value, 10);
  assert.equal(M.unitPrice(p('a', 'X', '', 60)), null);
});
test('basket prefers complete baskets, then lowest total including fees', () => {
  const lines = [{ name: 'X', qty: 2, offers: [p('a', 'X', '1 g', 10), p('b', 'X', '1 g', 9), p('c', 'X', '1 g', 1)] }, { name: 'Y', qty: 1, offers: [p('a', 'Y', '1 g', 5), p('b', 'Y', '1 g', 5)] }];
  const t = M.basketTotals(lines, { b: 20 }, ['a', 'b', 'c']);
  assert.deepEqual(t.map((x) => [x.store, x.total, x.missing.length]), [['a', 25, 0], ['b', 43, 0], ['c', 2, 1]]);
});
