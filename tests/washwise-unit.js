// Unit tests for WashWise pure logic (storage.js, backup.js).
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIES, emptyData, localDateString, isValidDateString, isFutureDate,
  computeStatus, wearRatio, validateItem, validateHistoryEntry, validateBackup,
  createStore, computeStats, needsWashingList, recentlyWornList,
  filterItems, sortItems, sortHistory,
} from '../storage.js';
import { exportHistoryCSV, csvCell, exportJSON } from '../backup.js';

const TODAY = '2026-11-27';

function item(overrides = {}) {
  return {
    id: 'item-1', name: 'Black T-shirt', category: 'T-shirts', colour: 'Black',
    threshold: 4, wearCount: 2, lastWashed: '2026-11-20', lastWorn: null,
    notes: '', createdAt: '2026-11-20T10:00:00.000Z', updatedAt: '2026-11-20T10:00:00.000Z',
    ...overrides,
  };
}

function memBackend() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  };
}

test('local dates: format and validity', () => {
  assert.equal(localDateString(new Date(2026, 0, 5)), '2026-01-05');
  assert.equal(isValidDateString('2024-02-29'), true); // leap day
  assert.equal(isValidDateString('2026-02-30'), false);
  assert.equal(isValidDateString('2026-13-01'), false);
  assert.equal(isValidDateString('2026-11-27'), true);
  assert.equal(isValidDateString('not-a-date'), false);
  assert.equal(isValidDateString('2026-1-5'), false);
});

test('future dates', () => {
  assert.equal(isFutureDate('2026-11-28', TODAY), true);
  assert.equal(isFutureDate('2026-11-27', TODAY), false);
  assert.equal(isFutureDate('2026-11-26', TODAY), false);
});

test('status boundaries', () => {
  assert.equal(computeStatus(item({ wearCount: 0 })), 'clean');
  assert.equal(computeStatus(item({ wearCount: 1, threshold: 4 })), 'worn');
  assert.equal(computeStatus(item({ wearCount: 3, threshold: 4 })), 'worn');
  assert.equal(computeStatus(item({ wearCount: 4, threshold: 4 })), 'needs-washing');
  assert.equal(computeStatus(item({ wearCount: 9, threshold: 4 })), 'needs-washing');
  assert.equal(wearRatio(item({ wearCount: 2, threshold: 4 })), 0.5);
});

test('validateItem accepts a good item and cleans it', () => {
  const r = validateItem(item({ name: '  Navy Jeans  ', colour: '  Navy ' }), TODAY);
  assert.equal(r.ok, true);
  assert.equal(r.item.name, 'Navy Jeans');
  assert.equal(r.item.colour, 'Navy');
  assert.equal(r.item.lastWashed, '2026-11-20');
});

test('validateItem rejects bad fields', () => {
  const bad = [
    [{ name: 'A' }, 'Name must be 2-100'],
    [{ name: 'x'.repeat(101) }, 'Name must be 2-100'],
    [{ category: 'Socks' }, 'Category'],
    [{ threshold: 0 }, 'threshold'],
    [{ threshold: 101 }, 'threshold'],
    [{ threshold: 2.5 }, 'threshold'],
    [{ wearCount: -1 }, 'Wear count'],
    [{ wearCount: 1.5 }, 'Wear count'],
    [{ lastWashed: '2026-11-28' }, 'future'],
    [{ lastWashed: '2026-02-30' }, 'valid date'],
    [{ notes: 'n'.repeat(501) }, 'Notes'],
    [{ colour: 'c'.repeat(101) }, 'Colour'],
  ];
  for (const [over, frag] of bad) {
    const r = validateItem(item(over), TODAY);
    assert.equal(r.ok, false, JSON.stringify(over));
    assert.match(r.errors.join(' '), new RegExp(frag));
  }
});

test('validateItem defaults: missing id, null lastWashed', () => {
  const { id, lastWashed, ...rest } = item();
  const r = validateItem(rest, TODAY);
  assert.equal(r.ok, true);
  assert.ok(r.item.id);
  assert.equal(r.item.lastWashed, null);
});

test('validateHistoryEntry', () => {
  const good = validateHistoryEntry({ itemId: 'i1', itemName: 'Tee', date: '2026-11-26', prevWearCount: 4 }, TODAY);
  assert.equal(good.ok, true);
  assert.equal(good.entry.itemName, 'Tee');
  const future = validateHistoryEntry({ itemId: 'i1', itemName: 'Tee', date: '2026-11-28', prevWearCount: 4 }, TODAY);
  assert.equal(future.ok, false);
  const neg = validateHistoryEntry({ itemId: 'i1', itemName: 'Tee', date: '2026-11-26', prevWearCount: -1 }, TODAY);
  assert.equal(neg.ok, false);
});

test('validateBackup accepts good data and rejects bad data', () => {
  const good = { version: 1, items: [item()], history: [], settings: { theme: 'system' } };
  assert.equal(validateBackup(good, TODAY).ok, true);
  const cases = [
    [{ ...good, version: 2 }, 'version'],
    [{ ...good, items: 'nope' }, 'array'],
    [{ ...good, history: {} }, 'array'],
    [{ ...good, settings: { theme: 'pink' } }, 'theme'],
    [{ ...good, items: [item(), item()] }, 'Duplicate'],
    [{ ...good, items: [item({ lastWashed: '2026-11-28' })] }, 'future'],
    [{ ...good, history: [{ itemId: 'i1', itemName: 'Tee', date: '2026-11-26', prevWearCount: 1, id: 'h1' }, { itemId: 'i1', itemName: 'Tee', date: '2026-11-26', prevWearCount: 1, id: 'h1' }] }, 'Duplicate'],
    [null, 'object'],
    ['junk', 'object'],
  ];
  for (const [input, frag] of cases) {
    const r = validateBackup(input, TODAY);
    assert.equal(r.ok, false, frag);
    assert.match(r.errors.join(' '), new RegExp(frag));
  }
});

test('store round trip, corrupt data, throwing backend', () => {
  const backend = memBackend();
  const store = createStore(backend);
  const d = emptyData();
  d.items.push(item());
  store.save(d);
  const loaded = store.load(TODAY);
  assert.equal(loaded.items.length, 1);
  assert.equal(loaded.items[0].name, 'Black T-shirt');
  assert.equal(store.isStorageOk(), true);

  // Corrupt JSON starts empty and is preserved.
  backend.setItem('washwise-v1', '{not json');
  const store2 = createStore(backend);
  const empty = store2.load(TODAY);
  assert.equal(empty.items.length, 0);
  assert.equal(store2.hasCorrupt(), true);
  assert.match(store2.getCorruptRaw(), /not json/);
  store2.clearCorrupt();
  assert.equal(store2.hasCorrupt(), false);

  // Invalid schema also counts as corrupt.
  backend.setItem('washwise-v1', JSON.stringify({ version: 9, items: [], history: [], settings: { theme: 'system' } }));
  const store3 = createStore(backend);
  assert.equal(store3.load(TODAY).items.length, 0);
  assert.equal(store3.hasCorrupt(), true);

  // Throwing backend: save keeps going, reports not ok.
  const throwing = {
    getItem: () => { throw new Error('denied'); },
    setItem: () => { throw new Error('denied'); },
    removeItem: () => { throw new Error('denied'); },
  };
  const store4 = createStore(throwing);
  store4.save(emptyData());
  assert.equal(store4.isStorageOk(), false);
  assert.deepEqual(store4.load(TODAY), emptyData());
});

test('stats, needs-washing order, recently worn', () => {
  const items = [
    item({ id: 'a', name: 'A', wearCount: 0, threshold: 3 }),
    item({ id: 'b', name: 'B', wearCount: 2, threshold: 3 }),
    item({ id: 'c', name: 'C', wearCount: 3, threshold: 3, lastWorn: '2026-11-26T09:00:00.000Z' }),
    item({ id: 'd', name: 'D', wearCount: 6, threshold: 3, lastWorn: '2026-11-27T08:00:00.000Z' }),
  ];
  assert.deepEqual(computeStats(items), { total: 4, clean: 1, worn: 1, needsWashing: 2 });
  // Highest wear ratio first: D (2.0) before C (1.0).
  assert.deepEqual(needsWashingList(items).map((i) => i.id), ['d', 'c']);
  assert.deepEqual(recentlyWornList(items, 5).map((i) => i.id), ['d', 'c']);
  assert.deepEqual(recentlyWornList(items, 1).map((i) => i.id), ['d']);
});

test('search, filter and sort', () => {
  const items = [
    item({ id: 'a', name: 'Black T-shirt', colour: 'Black', notes: 'gym', wearCount: 1, threshold: 4, createdAt: '2026-11-20T10:00:00.000Z' }),
    item({ id: 'b', name: 'Navy Jeans', category: 'Jeans', colour: 'Navy', notes: '', wearCount: 4, threshold: 4, createdAt: '2026-11-21T10:00:00.000Z' }),
    item({ id: 'c', name: 'White Shirt', colour: 'White', notes: 'work', wearCount: 0, threshold: 2, createdAt: '2026-11-22T10:00:00.000Z' }),
  ];
  assert.deepEqual(filterItems(items, { query: 'black' }).map((i) => i.id), ['a']);
  assert.deepEqual(filterItems(items, { query: 'GYM' }).map((i) => i.id), ['a']);
  assert.deepEqual(filterItems(items, { query: 'navy' }).map((i) => i.id), ['b']);
  assert.deepEqual(filterItems(items, { query: 'zzz' }).map((i) => i.id), []);
  assert.deepEqual(filterItems(items, { category: 'Jeans' }).map((i) => i.id), ['b']);
  assert.deepEqual(filterItems(items, { status: 'clean' }).map((i) => i.id), ['c']);
  assert.deepEqual(filterItems(items, { status: 'needs-washing' }).map((i) => i.id), ['b']);
  assert.deepEqual(filterItems(items, { query: 'shirt', status: 'worn' }).map((i) => i.id), ['a']);
  assert.deepEqual(sortItems(items, 'most-worn').map((i) => i.id), ['b', 'a', 'c']);
  assert.deepEqual(sortItems(items, 'priority').map((i) => i.id), ['b', 'a', 'c']);
  assert.deepEqual(sortItems(items, 'alphabetical').map((i) => i.id), ['a', 'b', 'c']);
  assert.deepEqual(sortItems(items, 'recent').map((i) => i.id), ['c', 'b', 'a']);
});

test('history sorts newest first', () => {
  const h = [
    { id: 'h1', itemId: 'a', itemName: 'A', date: '2026-11-20', prevWearCount: 3, washedAt: '2026-11-20T09:00:00.000Z' },
    { id: 'h2', itemId: 'a', itemName: 'A', date: '2026-11-25', prevWearCount: 4, washedAt: '2026-11-25T09:00:00.000Z' },
    { id: 'h3', itemId: 'b', itemName: 'B', date: '2026-11-25', prevWearCount: 2, washedAt: '2026-11-25T18:00:00.000Z' },
  ];
  assert.deepEqual(sortHistory(h).map((e) => e.id), ['h3', 'h2', 'h1']);
});

test('CSV escaping and formula neutralisation', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('=2+2'), "'=2+2");
  assert.equal(csvCell('+2+2'), "'+2+2");
  assert.equal(csvCell('-2+2'), "'-2+2");
  assert.equal(csvCell('@x'), "'@x");
  assert.equal(csvCell(4), '4');
  const data = {
    ...emptyData(),
    history: [
      { id: 'h1', itemId: 'a', itemName: '=Evil Shirt', date: '2026-11-25', prevWearCount: 4, washedAt: '2026-11-25T09:00:00.000Z' },
      { id: 'h2', itemId: 'b', itemName: 'Plain, Tee', date: '2026-11-24', prevWearCount: 2, washedAt: '2026-11-24T09:00:00.000Z' },
    ],
  };
  const csv = exportHistoryCSV(data);
  const lines = csv.trim().split('\n');
  assert.equal(lines[0], 'Date,Item,Previous wear count,Washed at');
  assert.equal(lines[1], "2026-11-25,'=Evil Shirt,4,2026-11-25T09:00:00.000Z");
  assert.equal(lines[2], '2026-11-24,"Plain, Tee",2,2026-11-24T09:00:00.000Z');
});

test('JSON export round-trips through validation', () => {
  const data = { ...emptyData(), items: [item()], history: [{ id: 'h1', itemId: 'item-1', itemName: 'Black T-shirt', date: '2026-11-25', prevWearCount: 2, washedAt: '2026-11-25T09:00:00.000Z' }] };
  const checked = validateBackup(JSON.parse(exportJSON(data)), TODAY);
  assert.equal(checked.ok, true);
  assert.equal(checked.data.items.length, 1);
  assert.equal(checked.data.history.length, 1);
});
