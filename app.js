// WashWise app: routing, rendering, item actions, settings, backup.
// All user text is placed with textContent, never innerHTML.
import {
  CATEGORIES, STORAGE_KEY, emptyData, newId, localDateString, isValidDateString,
  computeStatus, statusLabel, wearRatio, validateItem, validateBackup,
  createStore, computeStats, needsWashingList, recentlyWornList,
  filterItems, sortItems, sortHistory,
} from './storage.js';
import { exportJSON, exportHistoryCSV, backupFileName, historyCsvFileName } from './backup.js';

const todayStr = () => localDateString();
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------- store ----------
function makeBackend() {
  try {
    localStorage.setItem('__washwise-probe__', '1');
    localStorage.removeItem('__washwise-probe__');
    return localStorage;
  } catch (e) {
    const map = new Map();
    return {
      getItem: (k) => (map.has(k) ? map.get(k) : null),
      setItem: (k, v) => map.set(k, v),
      removeItem: (k) => map.delete(k),
    };
  }
}

const store = createStore(makeBackend());
let data = store.load(todayStr());
let saveFailed = false;

function save() {
  store.save(data);
  if (!store.isStorageOk() && !saveFailed) {
    saveFailed = true;
    const w = $('#storage-warning');
    w.textContent = 'Browser storage is unavailable, so changes are kept in memory only and will be lost when this tab closes.';
    w.hidden = false;
  }
}

// ---------- helpers ----------
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

function formatDate(dateStr) {
  if (!dateStr) return 'Never washed';
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function formatWorn(iso) {
  if (!iso) return 'Not worn yet';
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function download(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let toastTimer = null;
function toast(message) {
  const t = $('#toast');
  t.textContent = message;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3000);
}

// ---------- routing ----------
const PAGES = ['dashboard', 'clothes', 'laundry', 'settings'];
let route = 'dashboard';

function currentRoute() {
  const h = window.location.hash.replace('#', '');
  return PAGES.includes(h) ? h : 'dashboard';
}

function renderRoute() {
  route = currentRoute();
  for (const p of PAGES) {
    $('#page-' + p).hidden = p !== route;
  }
  $$('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === route));
  render();
}

window.addEventListener('hashchange', renderRoute);

// ---------- filters ----------
const filters = { query: '', category: '', status: '', sort: 'recent' };
const selected = new Set();

// ---------- cards ----------
function statusBadge(item) {
  const status = computeStatus(item);
  return el('span', 'badge badge-' + status, statusLabel(status));
}

function buildCard(item, { selectable = false } = {}) {
  const status = computeStatus(item);
  const card = el('article', 'card');
  const row = el('div', 'card-row');
  const titleBox = el('div');
  titleBox.appendChild(el('h3', 'card-title', item.name));
  const meta = [item.category, item.colour].filter(Boolean).join(' · ');
  titleBox.appendChild(el('p', 'card-meta', meta || item.category));
  row.appendChild(titleBox);
  row.appendChild(statusBadge(item));
  card.appendChild(row);

  const detail = el('p', 'card-detail', 'Wash after ' + item.threshold + (item.threshold === 1 ? ' wear' : ' wears'));
  card.appendChild(detail);

  const wearLine = el('div', 'wear-line');
  wearLine.appendChild(el('span', null, 'Wear count'));
  const bar = el('div', 'wear-bar');
  const fill = el('div', 'wear-fill' + (status === 'worn' ? ' is-worn' : status === 'needs-washing' ? ' is-needs' : ''));
  fill.style.width = Math.min(100, Math.round(wearRatio(item) * 100)) + '%';
  bar.appendChild(fill);
  wearLine.appendChild(bar);
  wearLine.appendChild(el('span', null, item.wearCount + '/' + item.threshold));
  card.appendChild(wearLine);

  card.appendChild(el('p', 'card-meta', 'Last washed: ' + formatDate(item.lastWashed)));
  card.appendChild(el('p', 'card-meta', 'Last worn: ' + formatWorn(item.lastWorn)));
  if (item.notes) card.appendChild(el('p', 'card-notes', item.notes));

  const actions = el('div', 'card-actions');
  const wearBtn = el('button', 'btn btn-small', 'Record Wear');
  wearBtn.type = 'button';
  wearBtn.addEventListener('click', () => recordWear(item.id));
  const washBtn = el('button', 'btn btn-small', 'Mark as Washed');
  washBtn.type = 'button';
  washBtn.addEventListener('click', () => markWashed([item.id]));
  const editBtn = el('button', 'btn btn-small', 'Edit');
  editBtn.type = 'button';
  editBtn.addEventListener('click', () => openItemDialog(item));
  const deleteBtn = el('button', 'btn btn-small', 'Delete');
  deleteBtn.type = 'button';
  deleteBtn.addEventListener('click', () => askDeleteItem(item));
  actions.append(wearBtn, washBtn, editBtn, deleteBtn);
  card.appendChild(actions);

  if (!selectable) return card;
  const wrap = el('div', 'laundry-check');
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = selected.has(item.id);
  checkbox.setAttribute('aria-label', 'Select ' + item.name + ' for bulk washing');
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) selected.add(item.id); else selected.delete(item.id);
    renderLaundrySelection();
  });
  wrap.append(checkbox, card);
  return wrap;
}

// ---------- actions ----------
function findItem(id) {
  return data.items.find((i) => i.id === id);
}

function recordWear(id) {
  const item = findItem(id);
  if (!item) return;
  item.wearCount += 1;
  item.lastWorn = new Date().toISOString();
  item.updatedAt = new Date().toISOString();
  save();
  render();
  toast(item.name + ': wear ' + item.wearCount + ' of ' + item.threshold + '.');
}

function washItems(ids) {
  const today = todayStr();
  const now = new Date().toISOString();
  let washed = 0;
  for (const id of ids) {
    const item = findItem(id);
    if (!item) continue;
    data.history.push({
      id: newId(),
      itemId: item.id,
      itemName: item.name,
      date: today,
      prevWearCount: item.wearCount,
      washedAt: now,
    });
    item.wearCount = 0;
    item.lastWashed = today;
    item.updatedAt = now;
    washed++;
  }
  if (washed === 0) return;
  save();
  selected.clear();
  render();
  toast(washed === 1 ? 'Marked as washed.' : washed + ' items marked as washed.');
}

function markWashed(ids) {
  washItems(ids);
}

// ---------- render ----------
function render() {
  renderDashboard();
  renderClothes();
  renderLaundry();
}

function renderDashboard() {
  const stats = computeStats(data.items);
  $('#stat-total').textContent = stats.total;
  $('#stat-clean').textContent = stats.clean;
  $('#stat-worn').textContent = stats.worn;
  $('#stat-needs').textContent = stats.needsWashing;

  const empty = stats.total === 0;
  $('#dashboard-empty').hidden = !empty;
  $('#dashboard-content').hidden = empty;
  if (empty) return;

  const needs = needsWashingList(data.items).slice(0, 5);
  const needsBox = $('#dashboard-needs');
  needsBox.replaceChildren();
  if (needs.length === 0) {
    needsBox.appendChild(el('p', 'count', 'Nothing needs washing right now.'));
  } else {
    for (const item of needs) needsBox.appendChild(buildCard(item));
  }

  const recent = recentlyWornList(data.items, 5);
  const recentBox = $('#dashboard-recent');
  recentBox.replaceChildren();
  if (recent.length === 0) {
    recentBox.appendChild(el('p', 'count', 'No wears recorded yet. Use Record Wear on an item.'));
  } else {
    for (const item of recent) recentBox.appendChild(buildCard(item));
  }
}

function renderClothes() {
  const list = sortItems(filterItems(data.items, filters), filters.sort);
  const count = $('#clothes-count');
  count.textContent = data.items.length === 0
    ? ''
    : list.length === data.items.length
      ? data.items.length + (data.items.length === 1 ? ' item' : ' items')
      : list.length + ' of ' + data.items.length + ' items';
  $('#clothes-empty').hidden = data.items.length !== 0;
  $('#clothes-nomatch').hidden = !(data.items.length > 0 && list.length === 0);
  const box = $('#clothes-list');
  box.replaceChildren();
  for (const item of list) box.appendChild(buildCard(item));
}

function renderLaundry() {
  const needs = needsWashingList(data.items);
  $('#laundry-empty').hidden = needs.length !== 0;
  $('#laundry-content').hidden = needs.length === 0;
  const box = $('#laundry-list');
  box.replaceChildren();
  for (const item of needs) box.appendChild(buildCard(item, { selectable: true }));
  renderLaundrySelection();

  const history = sortHistory(data.history);
  $('#history-empty').hidden = history.length !== 0;
  const hbox = $('#history-list');
  hbox.replaceChildren();
  for (const entry of history) {
    const li = document.createElement('li');
    li.appendChild(el('span', 'history-name', entry.itemName));
    li.appendChild(el('span', 'history-meta', formatDate(entry.date)));
    li.appendChild(el('span', 'history-meta', 'Worn ' + entry.prevWearCount + (entry.prevWearCount === 1 ? ' time' : ' times') + ' before washing'));
    hbox.appendChild(li);
  }
}

function renderLaundrySelection() {
  const needs = needsWashingList(data.items);
  const allSelected = needs.length > 0 && needs.every((i) => selected.has(i.id));
  const selectAll = $('#select-all');
  selectAll.checked = allSelected;
  $('#selected-count').textContent = selected.size === 0
    ? ''
    : selected.size + ' selected';
  $('#bulk-wash').disabled = selected.size === 0;
}

// ---------- item dialog ----------
const itemDialog = $('#item-dialog');
const itemForm = $('#item-form');
let editingId = null;
let dialogTrigger = null;

// After a dialog closes and the page re-renders, the control that opened the
// dialog may be gone (for example, adding the first item hides the empty
// state that held its Add button). Focus the trigger when it is still
// visible, otherwise the first visible Add Clothing button, otherwise the
// current page heading, so keyboard users are never left on <body>.
function restoreDialogFocus() {
  if (dialogTrigger && dialogTrigger.isConnected && dialogTrigger.offsetParent !== null) {
    dialogTrigger.focus();
    return;
  }
  const btn = $$('[data-add-clothing]').find((b) => b.offsetParent !== null);
  if (btn) { btn.focus(); return; }
  const h = document.querySelector('#page-' + route + ' h1');
  if (h) { h.setAttribute('tabindex', '-1'); h.focus(); }
}

function fillCategorySelect(select, includeAll) {
  select.replaceChildren();
  if (includeAll) {
    const all = document.createElement('option');
    all.value = '';
    all.textContent = 'All categories';
    select.appendChild(all);
  }
  for (const c of CATEGORIES) {
    const opt = document.createElement('option');
    opt.value = c;
    opt.textContent = c;
    select.appendChild(opt);
  }
}

function openItemDialog(item) {
  editingId = item ? item.id : null;
  dialogTrigger = document.activeElement;
  $('#item-dialog-title').textContent = item ? 'Edit clothing' : 'Add clothing';
  $('#form-errors').hidden = true;
  $('#f-name').value = item ? item.name : '';
  $('#f-category').value = item ? item.category : CATEGORIES[0];
  $('#f-colour').value = item ? item.colour : '';
  $('#f-threshold').value = item ? String(item.threshold) : '3';
  $('#f-wearcount').value = item ? String(item.wearCount) : '0';
  $('#f-lastwashed').value = item && item.lastWashed ? item.lastWashed : '';
  $('#f-notes').value = item ? item.notes : '';
  itemDialog.showModal();
  $('#f-name').focus();
}

itemForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const errorsBox = $('#form-errors');
  const raw = {
    id: editingId || undefined,
    name: $('#f-name').value,
    category: $('#f-category').value,
    colour: $('#f-colour').value,
    threshold: Number($('#f-threshold').value),
    wearCount: Number($('#f-wearcount').value),
    lastWashed: $('#f-lastwashed').value || null,
    notes: $('#f-notes').value,
  };
  const existing = editingId ? findItem(editingId) : null;
  if (existing) {
    raw.lastWorn = existing.lastWorn;
    raw.createdAt = existing.createdAt;
  }
  const checked = validateItem(raw, todayStr());
  if (!checked.ok) {
    errorsBox.textContent = checked.errors.join(' ');
    errorsBox.hidden = false;
    return;
  }
  if (existing) {
    Object.assign(existing, checked.item, { updatedAt: new Date().toISOString() });
    toast(existing.name + ' updated.');
  } else {
    data.items.push(checked.item);
    toast(checked.item.name + ' added.');
  }
  save();
  itemDialog.close();
  render();
  restoreDialogFocus();
});

$('#item-cancel').addEventListener('click', () => itemDialog.close());
$$('[data-add-clothing]').forEach((btn) => btn.addEventListener('click', () => openItemDialog(null)));

// ---------- confirm dialog ----------
const confirmDialog = $('#confirm-dialog');
let confirmAction = null;

function askConfirm(title, text, okLabel, action) {
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-ok').textContent = okLabel;
  dialogTrigger = document.activeElement;
  confirmAction = action;
  confirmDialog.showModal();
}

confirmDialog.addEventListener('close', () => {
  if (confirmDialog.returnValue === 'ok' && confirmAction) {
    const action = confirmAction;
    confirmAction = null;
    action();
  } else {
    confirmAction = null;
  }
});
$('#confirm-cancel').addEventListener('click', () => confirmDialog.close());

function askDeleteItem(item) {
  askConfirm(
    'Delete this item?',
    item.name + ' will be removed. Its washing history entries are kept.',
    'Delete',
    () => {
      data.items = data.items.filter((i) => i.id !== item.id);
      selected.delete(item.id);
      save();
      render();
      // Deferred: this runs inside the dialog close event, and the browser's
      // own focus restore runs after the event handler, so wait a tick.
      setTimeout(restoreDialogFocus, 0);
      toast(item.name + ' deleted.');
    },
  );
}

// ---------- filters wiring ----------
$('#search').addEventListener('input', (e) => { filters.query = e.target.value; renderClothes(); });
$('#filter-category').addEventListener('change', (e) => { filters.category = e.target.value; renderClothes(); });
$('#filter-status').addEventListener('change', (e) => { filters.status = e.target.value; renderClothes(); });
$('#sort').addEventListener('change', (e) => { filters.sort = e.target.value; renderClothes(); });
$('#clear-filters').addEventListener('click', () => {
  filters.query = '';
  filters.category = '';
  filters.status = '';
  $('#search').value = '';
  $('#filter-category').value = '';
  $('#filter-status').value = '';
  renderClothes();
});

// ---------- laundry bulk wiring ----------
$('#select-all').addEventListener('change', (e) => {
  const needs = needsWashingList(data.items);
  if (e.target.checked) needs.forEach((i) => selected.add(i.id));
  else selected.clear();
  renderLaundry();
});
$('#bulk-wash').addEventListener('click', () => {
  const ids = [...selected];
  if (ids.length === 0) return;
  askConfirm(
    'Mark ' + ids.length + (ids.length === 1 ? ' item' : ' items') + ' as washed?',
    'Wear counts reset to zero and a history entry is added for each item.',
    'Mark as washed',
    () => { washItems(ids); setTimeout(restoreDialogFocus, 0); },
  );
});

// ---------- theme ----------
function applyTheme() {
  let theme = data.settings.theme || 'system';
  if (theme === 'system') {
    theme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  document.documentElement.dataset.theme = theme;
  $$('input[name="theme"]').forEach((r) => { r.checked = r.value === data.settings.theme; });
}

$$('input[name="theme"]').forEach((radio) => radio.addEventListener('change', () => {
  data.settings.theme = radio.value;
  save();
  applyTheme();
}));

window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
  if (data.settings.theme === 'system') applyTheme();
});

// ---------- settings: export / import / delete ----------
$('#export-json').addEventListener('click', () => {
  download(backupFileName(todayStr()), exportJSON(data), 'application/json');
  toast('Backup downloaded.');
});

$('#export-csv').addEventListener('click', () => {
  download(historyCsvFileName(todayStr()), exportHistoryCSV(data), 'text/csv');
  toast('Laundry history downloaded.');
});

$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files && e.target.files[0];
  const msg = $('#import-message');
  msg.hidden = false;
  msg.className = 'message';
  if (!file) { msg.hidden = true; return; }
  let text;
  try {
    text = await file.text();
  } catch (err) {
    msg.textContent = 'Could not read that file.';
    msg.classList.add('error');
    e.target.value = '';
    return;
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    msg.textContent = 'That file is not valid JSON. Nothing was changed.';
    msg.classList.add('error');
    e.target.value = '';
    return;
  }
  const checked = validateBackup(parsed, todayStr());
  if (!checked.ok) {
    msg.textContent = 'Import rejected: ' + checked.errors.join(' ') + ' Nothing was changed.';
    msg.classList.add('error');
    e.target.value = '';
    return;
  }
  data = checked.data;
  selected.clear();
  save();
  applyTheme();
  render();
  msg.textContent = 'Backup imported: ' + data.items.length + ' items, ' + data.history.length + ' history entries.';
  msg.classList.add('ok');
  e.target.value = '';
  toast('Backup imported.');
});

const deleteInput = $('#delete-confirm');
const deleteBtn = $('#delete-all');
deleteInput.addEventListener('input', () => {
  deleteBtn.disabled = deleteInput.value.trim() !== 'DELETE';
});
deleteBtn.addEventListener('click', () => {
  askConfirm(
    'Delete all data?',
    'This permanently deletes every clothing item, every washing history entry and your settings. This cannot be undone.',
    'Delete everything',
    () => {
      data = emptyData();
      selected.clear();
      try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* in-memory fallback keeps going */ }
      save();
      deleteInput.value = '';
      deleteBtn.disabled = true;
      applyTheme();
      renderRoute();
      toast('All data deleted.');
    },
  );
});

// ---------- corrupt data ----------
if (store.hasCorrupt()) {
  $('#corrupt-box').hidden = false;
  $('#download-corrupt').addEventListener('click', () => {
    download('washwise-corrupt-data.json', store.getCorruptRaw() || '', 'application/json');
  });
  $('#dismiss-corrupt').addEventListener('click', () => {
    store.clearCorrupt();
    $('#corrupt-box').hidden = true;
  });
}

// ---------- service worker ----------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {
      // Offline support is a bonus; the app works without it.
    });
  });
}

// ---------- init ----------
fillCategorySelect($('#f-category'), false);
fillCategorySelect($('#filter-category'), true);
applyTheme();
renderRoute();
