# WashWise

Know what needs washing, and when.

WashWise is a personal laundry and clothing usage tracker. Record how often
you wear clothes, see what has reached its washing threshold, wash items
one by one or in bulk, and keep a washing history — without relying on
memory. Everything is stored in the browser only (localStorage). No
accounts, no servers, no external requests. It works offline after the
first load, thanks to a service worker that caches the app files.

## Features

- **Dashboard** — live counts (Total, Clean, Worn, Needs Washing), up to five
  items needing washing, recently worn items. Empty state: "Your laundry,
  under control."
- **My Clothes** — add, edit, search, filter and delete clothing items.
  Each card shows name, category, wear count, washing threshold, last
  washed date and current status, with quick actions for Record Wear,
  Mark as Washed, Edit and Delete.
- **Laundry** — items that reached their washing threshold, multi-select
  bulk washing, and a chronological washing history with item names,
  dates and previous wear counts.
- **Settings** — light / dark / system theme, JSON backup export,
  validated JSON backup import, CSV laundry history export, and
  permanent data deletion gated on typing DELETE.

## Rules

- Clothing name: 2–100 characters. Category: required (Shirts, T-shirts,
  Trousers, Jeans, Jackets, Sweaters, Sportswear, Bedding, Towels, Other).
  Colour: optional. Washing threshold: whole number, 1–100 wears.
  Current wear count: whole number, 0 or more, default 0. Last washed
  date: optional, never in the future. Notes: optional, at most 500
  characters.
- Status is automatic: Clean (0 wears), Worn (below threshold),
  Needs Washing (threshold reached or exceeded).
- Record Wear adds one wear and stamps the last worn time. Mark as
  Washed resets the wear count to zero, updates the washing date and
  adds a history entry. Deleting an item keeps its history entries.
- Search matches name, colour and notes. Filters: category and status.
  Sorting: most worn, washing priority, alphabetical, recently added.
- Backup import validates the entire file before replacing anything.
  Damaged saved data is preserved for download instead of being lost.

## Files

- `index.html` — app shell and pages
- `styles.css` — styling, light/dark themes, responsive layout
- `app.js` — UI, routing, actions, settings
- `storage.js` — data layer, validation, status and statistics
- `backup.js` — JSON export and CSV history export
- `sw.js` — service worker for offline use
- `manifest.webmanifest` — installable app metadata
- `assets/icon-192.png`, `assets/icon-512.png` — app icons

## Run locally

Open `index.html` in a browser, or serve the folder over HTTP:

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000/

## Tests

```sh
npm test
NODE_PATH=/home/hatch/workspace/greek-video/node_modules node tests/washwise-test.cjs
NODE_PATH=/home/hatch/workspace/greek-video/node_modules node tests/washwise-responsive.cjs
```

## Privacy

All data stays on your device in localStorage under the key `washwise-v1`.
Nothing leaves the browser.
