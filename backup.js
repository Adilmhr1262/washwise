// WashWise backup and export helpers. Pure functions, no DOM access.
import { sortHistory } from './storage.js';

export function exportJSON(data) {
  return JSON.stringify(data, null, 2);
}

// CSV cell: quote when needed; prefix =, +, -, @, tab or CR with an apostrophe
// so a spreadsheet never runs cell content as a formula.
export function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  if (/[",\n\r]/.test(s)) return '"' + s.replace(/"/g, '""') + '"';
  return s;
}

// Laundry history as CSV: date, item name, previous wear count, washed time.
export function exportHistoryCSV(data) {
  const rows = [['Date', 'Item', 'Previous wear count', 'Washed at']];
  for (const entry of sortHistory(data.history)) {
    rows.push([entry.date, entry.itemName, String(entry.prevWearCount), entry.washedAt]);
  }
  return rows.map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

// Suggested download filenames, local date stamped.
export function backupFileName(todayStr) {
  return 'washwise-backup-' + todayStr + '.json';
}

export function historyCsvFileName(todayStr) {
  return 'washwise-laundry-history-' + todayStr + '.csv';
}
