# Warehouse

A single service consisting of four applications on a shared Supabase database (project `zayavki`, ref `okgzagezzeeglkyrwbzv`, Frankfurt):

- **Consumption Tracking** (`/uchet/`) — tracking requests, “Warehouse”, “1C”, inventory, stock comparison, and transfers. Works with a local browser copy and synchronizes with Supabase.
- **License Plates** (`/nomera/`) — scooter license plates: a mover scans a QR code and selects the required plates; the scooter is added to the day's list. The person applying the plates takes the job and marks the completed plates. Available to hleb, the foreman (third item in the section menu), and any “guy” with “License Plates” enabled.
- **Knowledge Base** (`/baza/`) — labeled cells containing instruction files (Word, Excel, PDF, images). Everyone can view them; only hleb can edit them.
- **Parts Requests** (`/zakaz/`) — the repair-person app (role `repair`): each repair person's own parts orders; hleb processes them in the “Orders” tab of Consumption Tracking.

There is one login for all applications. Switch applications using the menu button on the left of the top bar (cube with an arrow, no text label; menu items: “Consumption Tracking” / “Knowledge Base”). The tracking tabs are displayed in a row in the header: [Tracking | Orders] · [Warehouse | 1C] (each pair shares the available width) · Inventory (“Orders” and “Inventory” are only available to hleb; at 1200 px the label becomes “Invent.”; on phones, “Orders” and “Inventory” are icons; the “Orders” icon has a badge showing the number of new orders).

All halves are equal in size, and both pairs have the same width. For users without “Orders”, “Tracking” occupies the full button. The tab row is hidden for shift workers; it is also hidden on phones while a request is open (there is a “‹” back-to-list control instead). On phones, the version label is hidden at widths below 370 px (below 430 px for hleb). The right side contains the version and profile icon (account, synchronization, backup, sign out).

Version **v3.0** (Dec 20 — new header, bottom bar for “guys”, access toggles, manual dark theme; do not increment further without the user's instruction). Update it in five places: `APP_VERSION` in `uchet/js/core.js`, `baza/app.js`, `zakaz/app.js`, `nomera/app.js`, and `CACHE_NAME` in `sw.js`.

## Own server in Russia (no VPN)

Supabase cannot be accessed from Russia without a VPN, so the application can also run through a private server:

- ADMAN VPS (step2+ plan, 2 cores / 4 GB / 40 GB, Ubuntu 24), IP `82.147.88.247`, domain `z53716.adman.cloud` (free from the hosting provider). Only the user has the root password.
- Flow: me → GitHub (private) → server runs `git pull` over HTTPS every 2 minutes (cron `/etc/cron.d/sklad2-pull`) → phones connect only to the server; `/sb/` → Supabase.
- Setup: `server/setup.sh` (nginx + Let's Encrypt HTTPS + automatic renewal). Safe to run again: `bash /var/www/sklad2/server/setup.sh`.
- Custom domain: create an A record at the registrar pointing to `82.147.88.247`, then run `bash /var/www/sklad2/server/setup.sh new-domain.ru z53716.adman.cloud` (the first domain is primary; all listed domains work; list is in `/etc/sklad2-domains`). Log in again at the new address and add the phone home-screen icon again.
- Server access to GitHub uses a key (fine-grained token, Sklad2 only, Contents: Read-only) in `/root/.git-credentials`. If it expires, create a new token at https://github.com/settings/personal-access-tokens, then run `sklad2-token` on the server. The hosting provider blocks SSH to GitHub, so HTTPS is used.
- The repository has been private since Nov 30: `glebink.github.io` no longer works. Cloudflare Pages has been removed.
- `/sb/` on the server acts as a proxy to Supabase (data, authentication, files, websocket). `auth.js` automatically uses `/sb` if the site is not opened from github.io / pages.dev. Data is still stored in Supabase.
- The server does not serve internal files (`NOTES.md`, `tests/`, `server/`, `.git`).
- Fallback option if the proxy stops working: run a private Supabase instance on the same server (4 GB is sufficient).

## Links

- Repository: https://github.com/Glebink/Sklad2 (`main` branch, private)
- Website: https://z53716.adman.cloud/ — tracking `/uchet/`, repair requests `/zakaz/`, knowledge base `/baza/`, license plates `/nomera/`
- Supabase: https://supabase.com/dashboard/project/okgzagezzeeglkyrwbzv
  - SQL Editor: https://supabase.com/dashboard/project/okgzagezzeeglkyrwbzv/sql/new
  - Table Editor: https://supabase.com/dashboard/project/okgzagezzeeglkyrwbzv/editor
  - Users: https://supabase.com/dashboard/project/okgzagezzeeglkyrwbzv/auth/users
  - API: https://okgzagezzeeglkyrwbzv.supabase.co (phones in Russia access it through `/sb/` on the server)

Do not put keys or passwords in this file or in the repository.

## Files

```text
index.html          redirects to the last opened section
auth.js, auth.css   shared login, Supabase client
lib/                supabase-js 2.45.4 (from npm) and IBM Plex fonts (lib/fonts) — local, no CDN
                    lib/three — three.js 0.170.0 (from npm): three.module.min.js + OrbitControls.js (import corrected to ./three.module.min.js)
                    lib/kb — knowledge-base file viewer (from npm, loaded on demand):
                      docx-preview 0.4.1 + jszip 3.10.1 (Word), xlsx 0.18.5 mini (Excel), pdf.js 3.11.174 legacy (PDF)
sw.js               service worker (cache, offline support)
manifest.json, icon-192.png, icon-512.png
stamp.sh            adds ?v=… version tags to CSS/JS in index.html (run before committing CSS/JS changes)
tests/              browser tests (Playwright):
                      run.js           runs three scenarios in parallel; filter by name
                      helpers.js       shared utilities: device, wait for quiet, eq assertions, initial data
                      fake-server.js   in-memory server mock (tables, role permissions)
                      fake-auth.js     login mock (used instead of auth.js)
                      section tests: uchet.js, sklad.js, karta.js, zakazy.js, nomera.js, baza-akkaunty.js, sync.js
                      fixtures/        test files
uchet/              index.html, style.css and js/ — scripts sharing a global scope,
                    loaded in this order:
                      core          data, utilities, version
                      search        part search for suggestions (shared with zakaz/)
                      consumption   “Tracking” tab, input row, suggestions
                      tickets       request list, creation, checkbox circles
                      warehouse     “Warehouse”
                      tabs          tabs, sorting, global search
                      stock-import  1C import, transfers, comparison
                      onec          “1C”, models, categories
                      ui            header, navigation
                      sync          backup, synchronization, merging
                      inventory     “Inventory” section (displayed as “1C”)
                      orders        “Orders” tab (repair-person orders)
                      map           warehouse “Map” tab (hleb only); 3D — map3d.js (module, loaded when opened)
                      accounts      “Accounts” in the profile window (hleb only)
                      start         startup
baza/               index.html, app.js, style.css — list; view.html, view.js, view.css — file viewer; common.js — shared
                    (styles layered over ../uchet/style.css — same appearance as tracking)
zakaz/              index.html, app.js, style.css — repair-person app (styles layered over ../uchet/style.css,
                    search — ../uchet/js/search.js)
server/             setup.sh — private server setup (nginx, Supabase proxy, HTTPS)
```

There are no external requests except to Supabase. The public (anon) key may be stored in `auth.js`; access is restricted by RLS and server-side permissions.

## Data

| What | Where |
|---|---|
| Tracking, warehouse, 1C, transfers, Bestuzhevskaya stock, inventory, hleb checkmarks | `sklad_kv`, one row per key |
| Previous versions of keys | `sklad_kv_log` |
| Knowledge base: cells (name, order, file list) | `kb_cells` table (`files` — `[{path, name, type, size}]`) |
| Knowledge-base files | private `kb` bucket, up to 50 MB per file |
| Repair-person orders | `parts_orders` table (`author`, `items` `[{code, name, qty, issued?}]` — repair person's list, `status` new/picking/ready/partial/cancel, `hleb_items` — hleb's picking list, `base_items` — list accepted by the repair person, `sent_at`, `accounted_at`) |
| Roles, names, logins | `profiles` (`role`, `name`, `login`) — readable by everyone who is signed in |
| Repair-person photos | `user_avatars` table (`login`, `data` — 256 px JPEG as a data URL): each repair person writes their own; they and hleb can read it |
| Sorting, filters, edit history | stored only in the device browser |

`sklad_kv` keys (the same data is stored in the browser under `sklad2_*`):

- Warehouse part photos: each item has `photo` (part shown on the scooter) and `photo2` (the part itself), which are paths in the private `part_photos` bucket (readable by all signed-in users via `sklad_session_ok()`; only hleb can write/delete). URLs are temporary (`createSignedUrls` in batches, 5-hour cache; `fillPartPhotos` / `openPartPhoto` in `search.js`).
- Each item is a two-row card: top row: code | model | 1C stock | ⋮; bottom row: name | photos (two photos share the width; tapping opens the photo full-screen, `#photoView`: shared viewer `photoViewOpen` / `photoViewClose` in `search.js` for Tracking and repair people, displayed above dialogs, background locked using the same `syncModalLock`; mouse wheel zooms toward cursor (up to ×8), zoomed image can be dragged with mouse/finger, pinch to zoom, double-tap toggles ×2.5 / back, tap without moving or press Esc to close). Without a photo, the name uses the full width (`no-ph`) and height follows the text; cards with photos use `has-photo`.
- In the Tracking, 1C, Inventory, and Orders tables, codes use `codeCellHtml` (`core.js`): multiple codes are stacked vertically, each has its own `.code-text`, and only the tapped code is copied. The card code uses `cardCodeHtml` (`search.js`): multiple codes (“A / B”) appear on one line separated by “/”; each is copied with its own tap (the card is not selected). If they do not fit, the font shrinks to fit the cell width (CSS container query, `--n` is the character count, minimum 8 px). If the 1C code is one of the item's codes, the green 1C row does not repeat it.
- The table header appears only in the “1C” tab, above the stock amount (for repair people, the label is “Stock”). The Warehouse item editor has code and name, followed by compact controls: “Category [list]”, “Model [list]” (opens like the category list; any number can be selected, including all three; button shows e.g. “4.0 · 5.0 · 9Bot”), “Group 4.0 / 5.0 [list]” (label on the left, field on the right). It can only be closed using “Cancel” / “Save”.
- All dialogs (`.modal-box`) fit within the screen and scroll internally; while a dialog is open, the page is fixed (`syncModalLock`: `body` uses `position: fixed`, then scrolling is restored; `overflow: hidden` did not work on iPhone). The hleb item editor has two photo slots (no labels; first is `photo`, second is `photo2`); dialog background is `--suggest-bg` (same as Tracking suggestions): Upload / Replace (compress to 1200 px → `wh/…jpg`) / Remove (removes only the reference; the file remains).
- The repair-person catalog includes `photo`, `photo2` (`sklad_catalog_list`). Items are separate cards with an 8 px gap (for hleb and repair people). “In box” (optional integer field `box` > 0; hleb enters it in the editor after the keywords): on desktop (≥ 900 px), the card has an “In box: N” cell between code and model (`has-box` class; photo is below model/stock/⋮ as usual); not shown on phones or to repair people yet.
- The Warehouse filter row (category, group, ✎, ↶ ↷) sticks below the search row (`position: sticky`, `top: var(--sticky-bottom)` — bottom of header, set by `syncStickyTopHeight`; `body` uses `overflow-x: clip`, not `hidden`, or sticky will not work); `scrollRowIntoView` accounts for its height.
- Dec 6 — one-time import: photos from `Catalog YGW 5.0.xlsx` (knowledge base). On group sheets, the main image for each “Package No.” block (part on the scooter, highlighted in red) → 800 px JPEG → `part_photos/cat5/<code>.jpg` (131 files); set as `photo` for 135 warehouse items with matching codes (some codes are shared with 4.0). 23 catalog codes are not in the warehouse. Backup before changes: `backup_20261206_kv`.
- Second photos (the part itself — the largest of the remaining images in the block) → `cat5/d/<code>.jpg` (43 files), set as `photo2` for 44 items; drawings and strips were excluded: 210NM50, 456JY50, 763KG50, 513TZ50, 514TZ50, 804YX04-23, 141HL50, 182ZD50, 805YX05-25.
- Dec 6 — one-time import: photos from `Catalog 4.0.xlsx` (sheets “Parts”, “Catalog”: code in column C, image in column D of the same row) → `part_photos/cat4/<code>.jpg` (103 files), set as `photo` for 103 warehouse items that did not already have a photo; items shared with 5.0 retained their 5.0 photos. Excluded: 840BY05-01-0 (almost blank image), row 118 (523TZ80-03-0-01 — 13 images; it already has a 5.0 photo). Total items with photos: 238.
- In hleb's “Warehouse”, tapping “1C” in the header sorts descending → ascending / ascending → descending (arrow is shown on the active sort). Items without a matching 1C entry (“—”) are always at the end. The “1C” hit area is wider than the label; previously, a missed tap landed on “Name” and sorted by name.

| Key | Description |
|---|---|
| `potreblenie_data_by_date_v3` | tracking requests: `YYYY-MM-DD`, `YYYY-MM-DD#2`… → items, quantities, author `by`, comment `note`, `created` |
| `potreblenie_warehouse_v1` | “Warehouse” `{parts, consumables}` (`consumables` is empty) |
| `potreblenie_onec_v1` | “1C” — same structure |
| `potreblenie_transfer_list_v1` | transfer list |
| `potreblenie_best_stock_v1` | stock at the second warehouse (Bestuzhevskaya) |
| `potreblenie_inventory_v1` | inventories |
| `potreblenie_checks_v1_hleb` | hleb's “accounted for” checkmarks |
| `potreblenie_catalog_v1` | shift-worker and repair-person catalog (group lists `groupLists`; code, name, models, 1C stock `ocqty`, keywords `keys`, category `cat`, model-to-group mapping `groups` ({model: group}), `wh` — Warehouse item). Generated by the server (trigger, `sklad_catalog_list`); not logged |

`sklad_kv_log` history: the previous version is written on every change; versions less than 10 minutes apart are consolidated into the later one; retained for 7 days (at least the latest 20 per key, no more than 1000). To roll back, take the `value` from the required version in Table Editor / SQL.

## Tracking synchronization

- The primary copy is local: the app works offline. Changes are sent 3 seconds after the last edit; reconciliation occurs when returning to the app and on a Realtime signal.
- If a key changes both on the device and on the server, changes are merged against the last common state (baseline in `sklad2_sync_base_v1`):
  - Item lists (“Warehouse”, “1C”, request items) are merged item by item. Quantities changed on both sides are combined as deltas. An item deleted on one side and untouched on the other is deleted; if it was changed on the other side, it is retained.
  - Items are matched by code. For placeholder 1C codes (one code used by different products: `Б210426`, `Б061026`, `ВРЕМЕННЫЙ`…), matching uses code + name + duplicate index.
  - Inventory is matched by item (code + name), not row number; the item list is taken from whichever side updated it.
  - Inventory and checkmarks are merged even without a saved baseline: entries made only here are added; if numeric values differ, the server value wins.
- “Data conflict” (red dot, choose “mine / server”) remains only for other keys when there is no baseline. The “Use server copy” / “Keep mine” buttons in the profile window are shown only in this case (and after restoring a backup). If the data matters, **do not click “Use server copy”** until the situation has been investigated.
- Synchronization is always automatic: the “Automatic synchronization” toggle was removed on Dec 20 (when disabled, it silently caused devices to diverge).
- Profile window (icon at top right): login and job title, one-line sync status with ↻, “Employee Accounts” (hleb), “Save History”, “Backup” (expand to save / restore a file), “Sign Out”.
- A new device (a key that has never been synchronized) only downloads server data during sync. Exception: after restoring a backup, the app asks what to do.
- If data could not be saved in the browser (storage full), Inventory immediately displays an error.
- Multiple tabs on one device share browser storage. When one tab writes data, the others immediately pick it up (`storage` event). Previously, a stale tab could overwrite another tab's changes with its old copy.

## Roles and login

| Role | Login | Permissions |
|---|---|---|
| requester | hleb | Full access to tracking; knowledge-base admin; only this role can delete requests, add request comments, change request dates, and use Inventory |
| boss | boss | Full access to tracking; knowledge base is read-only |
| repair (repair person; `profiles.title`: Repair Person / Electronics Technician / Mover — same permissions) | individual login | `/zakaz/` only: own parts orders; Tracking and Knowledge Base are blocked (redirect plus restrictive server policies) |
| shift (shift worker) | sklad | “Tracking”: own request for today (one per day), items from any request for today and yesterday until 04:00 Moscow time; suggestions from the server catalog; Knowledge Base is read-only |

- Account email addresses are `login@zayavki.app` (domain inherited from the discontinued “Purchase Requests”; do not change it). hleb creates repair-person accounts: Profile → “Employee Accounts” (tap “+” at the top to open the form; ✕ beside it closes the window). Wide table grouped by Repair people and electronics technicians / Movers / Foremen / Disabled; on phones, cards are used. Fields: name, login / password, job title, “License Plates” · “Order” · “Warehouse” toggles (the “Sections” area), and “Photos” · “Enabled” toggles (the “Permissions” area), plus “Name” and “Password”.
- Service accounts (hleb, manager, shift worker) are listed separately without toggles. Sections are `profiles.nomera / zakaz / sklad`, managed by `account_set_access`. Job title determines the initial set (`account_set_title` / `account_create`: Repair Person and Electronics Technician — “Order” + “Warehouse”; Mover — “License Plates”; Foreman — everything, and this cannot be changed); permissions can then be adjusted manually. The server checks the same flags (`app_flag()` in policies `plate_jobs_*`, `parts_orders_*`, `sklad_kv_repair`, `user_avatars_*`, `order_photos_insert`).
- “Warehouse” means the “Warehouse” tab and stock figures in “Order” suggestions; this is UI-only: the server provides the stock catalog to everyone with “Order” enabled. Apps make decisions using `Auth.access()` (`auth.js`): without “Order”, `/zakaz/` redirects to “License Plates”; if nothing is enabled, the “Access not enabled” screen appears; if both sections are enabled, a section menu with arrows to both appears.
- At the bottom are “Links”: links to the repair-person app and the home page, with “Copy” / “Send” actions (the address comes from the currently open site). Functions `accounts_list`, `account_create`, `account_set_password`, `account_set_name`, `account_set_disabled`, `account_set_photos`, `account_set_access` verify `app_login() = hleb`. If “Enabled” is off, login is blocked (with a confirmation prompt when disabling). If “Photos” is off (`profiles.photos = false`), the repair person has no camera button and the server rejects uploads.
- The repair person's password is stored as a copy for hleb (`account_passwords`, readable only by functions; user decision on Nov 24). Disabling an account sets `banned_until` = 2999 (not `infinity`: the login server does not read that value); orders remain. Other accounts are created in Authentication → Users plus a row in `profiles` (`role`, `name`, `login`). Repair people can only view their name. Users change their own passwords.
- “Today” is based on Moscow time (client `todayStr`, server).
- Login and password are case-insensitive: login is converted to lowercase, and the password is sent in lowercase (set server-side passwords in lowercase: `crypt($$password$$, gen_salt($$bf$$))`). If that fails and the entered value contains uppercase letters, a second attempt is made with the original casing (for legacy passwords).
- Login uses username and password only. Warehouse QR login was removed on Oct 30. The server provides data to shift workers only in sessions started by password login (`sklad_session_ok`, restrictive policy on `sklad_kv`).

## Security

- All tables use RLS; the `anon` (unauthenticated) role has no permissions on tables or functions. Do not delete rows from `sklad_kv`.
- The server (`sklad_kv_shift_guard`) allows shift workers to submit only tracking requests under the rules above; errors are in Russian and include a hint.
- UI buttons are for convenience; security is enforced on the server.
- The assistant does not perform database deletions (`delete`, `drop`, deleting rows from lists) itself: it provides SQL for the user to run in SQL Editor. The assistant applies other changes itself. SQL for the user should avoid single quotes (`$$…$$`, `array[$$…$$]`): when copied from a phone, `'` can turn into curly quotes `‘ ’`.

## Tracking: requests

- The request list is on the left (newest request dates at the top; numbering is based on request date and, within a day, on `created`; consistent across devices). The selected request is in the center. Card: number and date; item count and author; at the bottom, “⋮” and a comment (up to two lines). Left column (`--list-w`) is 273–400 px. Search on the left covers number, date, comment, item name, and part code.
- “+” creates a request for today (shift workers: one per day).
- For hleb: request date (number and list position follow request date; within a day, creation time is used; backdated requests move into the correct position and subsequent numbers shift), comment, “⋮” → comment / copy / cut / paste / delete (only unchecked items are copied or cut; “Paste (N)” inserts into another request and adds to its quantity; cut items are removed from the original only when pasted; clipboard is local to the device). The circle by the number is green when all items are checked.
- Empty requests are automatically deleted one hour after creation.
- The “Items” table is grouped by model (YGW 4.0 → YGW 5.0 → 9Bot → no model). “Qty” column: large quantity, with 1C stock in small text in the corner; “−” / “+” open an input dialog. “Accounted for” checkmarks are personal (for hleb, synchronized across his devices).
- Input row: magnifying glass (opens search within the request), “Part” with suggestions (ordered by model, 1C stock on the right; items with zero 1C stock appear last, as in Orders and Inventory; suggestion list background is lighter than the main background), quantity (blank = 1), “+”. Adding the same item again increases its quantity.

## “Warehouse” and “1C”

- One table: code, name; model(s) (up to two: `model`, `model2`) and 1C stock appear in the corner of the name. Header filter: All / Scooters ▸ model / Tools / Consumables / Clothing / Other (plus “Not in warehouse” and “Stock < N” in “1C”); selection is stored on the device.
- “Warehouse ↔ 1C” matching is by code; placeholder codes are matched by code and name (`ocName` on the Warehouse item). One model is assigned to each pair.
- Search keywords (comma-separated `keys` field on a Warehouse item, e.g. “tire, tyre, front tire”) are entered in the Warehouse item editor by hleb only. An item is found if all query words occur in the name together with one of the phrases (“tire 10” can match `10" Tire` if the word “tire” is present). Works everywhere: Tracking, shift-worker and repair-person suggestions (the server catalog includes `keys`), Inventory, Warehouse and 1C search, and request search. For 1C, Inventory, and request items, keywords come from the linked Warehouse item.
- In suggestions, keyword matches appear after code and name matches.
- For “Scooters”, “Parts | Consumables” appears next to the heading (on phones, on the line below): `kind = "cons"` marks a consumable; without it, the item is a part. Set manually in the editor (the “Part / Consumable” toggle directly below “Model”, only for “Scooters”; category is a dropdown button with an arrow). There are no automatic rules. Tapping the selected filter again resets to All. On Dec 5, 82 fastener items (bolts, nuts, screws, washers, rivets) were marked in one batch.
- Items are added to the Warehouse from “1C” using the “+” button. Warehouse quantity (`qty`) is not used in the UI.
- 1C stock cannot be edited manually; it is updated only by “⬆ Import” of an `.xlsx` file: updates stock for existing items (row key is code + name; duplicate rows in the file are summed), adds new items, and sets missing items to zero (with protection against incomplete exports). Names, models, and categories are not changed. Next to it is “+ Item” (“+” on phones): same form as editing a 1C item, plus “Stock” (only for a new item; later stock is updated by import); duplicate codes are rejected; new item is highlighted at the end; ↶ undoes.
- For Ninebot codes `AB.…`, numbers in the name (“(25)”, “22-25”) indicate the year, not the model. The model is determined from the name only by an explicit 9Bot label.

## Parts orders (repair person → hleb)

- Repair person (`/zakaz/`): own orders on the left (sequential number, date, status), selected order on the right; on phones these are two separate screens. “+” creates a new draft. The add row works like Tracking: suggestions from `potreblenie_catalog_v1` (search in `search.js`, 1C stock on the right), quantity, “+”; custom text is also allowed. Adding the same part again increases the quantity. Deleting an item requires confirmation: “Delete item?” (code — name · qty; dialog closes only with “No” / “Delete”). Changes are sent to the server after 0.6 seconds.
- Below the row is a model filter All / 4.0 / 5.0 / 9Bot: suggestions are limited to parts for that model (`model` or `model2`, by name, code, and keywords); selection is stored on the device, and suggestions open below the filter.
- “Send” makes the order appear for hleb. It can be edited while new or being picked (same rule on the server: RLS and trigger `parts_orders_guard` — only hleb can change status and the picking list). An unsent draft can be deleted.
- Picking (◷): hleb taps “Picking” (or enters “issued” for a new order) and works with a separate copy of the list (`hleb_items`); changes made by the repair person do not automatically appear in it. If the repair person edits the order, the update button (to the right of “Move to tracking”) shows “!”, the card says “! changed”, and the tab counter increases by 1. Tapping it opens a change summary (+ added / − removed / ~ was → became): “Accept” (update picking list to the new version; preserve “issued”, never exceeding the requested amount) or “Reject” (restore the repair person's list to the accepted version).
- The repair person sees “awaiting warehouse manager approval”. On ✓ / ~ / ✕, the picking list becomes the order list; unaccepted edits are rejected (with confirmation).
- Bin location (box number for the order): “Cell” field to the right of the order heading for hleb (`parts_orders.cell`, up to 10 characters; only hleb can change it — trigger); card displays “bin N”. Repair person sees “Cell N” next to the status; a completed (✓ / ~) order with a cell has a small tab above the card showing the number.
- New order for hleb: an orange “New order” popup appears at the bottom right (name, item count, cell, time; slides in from the right, bell shakes, border pulses), with a short sound. The browser tab title flashes “🔔 New order” while in the background. Popup remains until “Open” (opens that order immediately) or ✕. Orders already announced are tracked in `localStorage` `sklad2_ord_notified_v1` (shared across tabs; the very first run only records existing orders).
- Orders arrive through Realtime; fallback polling runs once per minute (`ordNotifyNew` in `orders.js`).
- Part photo: repair person has a centered camera button (first asks “Take a photo of the part?” Yes / No) (between the trash and “Send” buttons; for sent / picking orders it is above the caption). Camera → compress to 1600 px JPEG → private `order_photos` bucket (folder = login; repair person writes to their own folder, they and hleb can read) → “Photo” row (`photo` is the path) with thumbnail; quantity can be edited. For hleb, the name is replaced by an “Image” button that opens the photo full-screen.
- For hleb, a photo-only row has “?” in the code cell: “What part is this?” with Warehouse suggestions → code and name are added to the row (name, “—”, “Image” stacked vertically); such a row is treated as a normal item in Tracking. Unidentified photos are not transferred to Tracking. Identifying a photo in a new order does not start picking. Deleting the row/order deletes the file.
- The trash icon on hleb's order card deletes the order (with confirmation; the repair person can no longer see it either).
- hleb: “Orders” tab (`#orders`). Orders on the left: new orders at the top (oldest first among new orders), then the rest newest first; card shows name, status dot, “Accounted for” / “Not accounted for”.
- On the right: status — ◷ Picking / ✓ Ready / ✕ Cancel (“Ready” when “Qty” is less than requested is saved as “~ partially picked” — this is what the repair person sees; editing “Qty” on a ready order recalculates it; there is no separate “Partial” button. The same rule is enforced by the server trigger `parts_orders_guard`, so an old page cannot mark an under-fulfilled order as ready either). Table columns: Code (larger and brighter on desktop) / Name (model from Warehouse at end of row: 4.0 / 5.0 / 9Bot, plus ✓) / Qty (1C stock in the upper-right corner).
- On phones, rows are about 44 px high and fonts are larger. “Qty” means how much is being issued: initially the requested amount; if there is not enough, enter the available amount (under the number, “of N”). A row issued in a smaller quantity is yellow; zero is red.
- Tapping the name (not the photo or an accounted-for item) opens “Replace part” (same dialog as “?” on a photo, with Warehouse suggestions): code and name are changed, and the previous part is stored in `was` `{code, name}`. Under the name, hleb sees “was: …”; the repair person sees “instead of: …”. Reverting to the original removes `was`; this does not start picking. When accepting repair-person changes, a replacement is matched using both the new and previous part. ✓ next to the name is the “picked” marker (`done` on the item), like Tracking checkmarks, without a separate column.
- Editing “Qty” or checking ✓ on a new order starts picking. After ✓ / ~ / ✕, the repair person sees “Qty” and “Issued” columns; under-issued is yellow, not issued is red.
- “Move to tracking” (after “Ready” / “Partial”): only items marked ✓ are transferred (button is disabled if none are checked, with a hint next to it). Issued quantities go to the last tracking request created today (or a new one is created); the item uses the Warehouse code and name if it exists there.
- First, `accounted_at` is set on the server (transfer does not proceed without a connection, preventing duplicates); after that, the order can no longer be edited. A “✓ Accounted for …” label appears and the button becomes “Move again” (with confirmation; quantity is added to today's request, and `accounted_at` becomes the time of the latest transfer).
- The repair person sees the status and “Issued”, but not “Accounted for”. New orders and status changes arrive immediately (Realtime).
- At the top, the repair person has “Request | Warehouse”.
- “Warehouse” (`#sklad`) shows Warehouse items from the catalog (`wh`, category `cat`; category and model rules are shared in `uchet/js/search.js`) with 1C stock: search by name / code / keywords; category opens as a dropdown when the heading is tapped, as in Tracking Warehouse: All / Scooters ▸ (All / 4.0 / 5.0 / 9Bot / No model) / Tools / Consumables (selection stored on device). Clothing and “Other” are hidden from repair people. For 4.0 and 5.0 scooters, there is a group button “All groups ▾”, as for hleb (variant B), to the right of the category (repair people do not see item counts).
- “+” on a card opens a quantity dialog (−/+, default 1; closes only with “Cancel” / “Add”; tapping outside does not close it) → adds the part to the last request created today (`todayOrder`). If there are no requests today, or the last one is ready / partially picked / canceled, a new draft is created. If the last request is being picked, the addition is submitted as a change for hleb to approve. Adding the same part increases its quantity. At the bottom, “Added to request No. N” appears. The rest of Warehouse is read-only.
- Like hleb's Warehouse, cards show code | model | 1C stock (zero in red), then name | photo. “Stock” in the header sorts ↓ / ↑ / by name; tapping the code copies it (highlighted until another area is tapped). Code stays on one line; if it does not fit, the font shrinks (`fitCodes`, minimum 8 px).
- Repair-person profile (button on the right): photo (tap to select; compressed to 256 px; “Remove photo”), login, name. The photo appears on the profile button; for hleb it appears as a circle on the card and in the order heading (without a photo, the first letter of the name is used).

## Scooter license plates (`/nomera/`, roles `mover` and `hleb`)

- Mover: “Scan QR” (camera via `getUserMedia` + `lib/jsQR-1.4.0.js`, works the same on iPhone and Android; fallback is “Take a photo of the QR code” using the system camera, or enter the number manually). The QR contains a link such as `https://go.yandex/scooters?number=HC188A`; only the number is extracted (`parseCode`). The “Which plates are needed?” dialog offers front / rear / left / right → “Send”.
- The camera is opened once per session: the stream is not stopped between scans (otherwise Safari asks for permission on every `getUserMedia` call); it stops after 5 minutes without scanning or when the page is backgrounded. Persistent permission between visits is set in the browser (Safari: “Website Settings → Camera → Allow”; Chrome: “Allow”). “Flashlight: on / off” is available only if the camera supports `torch` (Chrome on Android; not Safari on iPhone); it turns off when the scanner closes.
- “Already queued” is shown as a large yellow heading and banner (`nm-dupmode` class).
- Scanning the same number again on the same day shows “Already queued” (status, who submitted it, which plates) and “Edit”. Any mover or hleb can remove it from the queue.
- Day list cards show number, status, submitted by / assigned to, plate tiles (tap to mark completed), “Take”, “In progress”, “Done”, “Edit”, “Remove”. Filter: Queue / In progress / Done / All. The server automatically sets “Done” when all required plates are checked.
- One list per day (Moscow time). At midnight, a new list starts; the previous one is under “History” (days, read-only). No sound or popups.
- Data is in `plate_jobs` (`day`, `code`, `need`/`done` from front/rear/left/right, `status` new/work/done, `author`, `taken_by`; unique `day + code`). Trigger `plate_jobs_guard` calculates the day, status, and validates the number. RLS: mover and requester can view and write; only today's entries can be changed or removed. Realtime is enabled.
- Role `mover`: added as a value of `profiles.role`; `*_repair` policies (Tracking, history, Knowledge Base) also block movers. The role is assigned by selecting “Mover” in “Employee Accounts” (`account_set_title` / `account_create`: Mover → `mover`, all others → `repair`). Repair people and movers cannot access Tracking or Knowledge Base; `/zakaz/` and `/nomera/` access is controlled by the toggles in “Employee Accounts” (see above).
- **Foreman** (role `foreman`, job title “Foreman” in “Employee Accounts”): Tracking works in shift-worker mode (`isShift()` for both roles: own request for today, items from any request for today and yesterday until 04:00, Warehouse data from catalog `potreblenie_catalog_v1`; server policies `sklad_kv_*`, `sklad_kv_log_select` and trigger `sklad_kv_shift_guard` treat `foreman` as a shift worker). Also has “Orders” (same as hleb: picking, statuses, cell, move to tracking; policies `parts_orders_*`, `order_photos_*`, `user_avatars_read` and trigger `parts_orders_guard` also allow `foreman`) and “Warehouse” (read-only catalog view; no “1C”, Inventory, Map, Accounts, or editing). Knowledge Base is read-only; “License Plates” is available in the section menu (in Tracking, Knowledge Base, and License Plates).
- `role-foreman` class on `body` controls tab styling.

## Warehouse map (the “Map” tab, hleb only; on phones it is an icon, vertically arranged: 3D, panel; buttons are under “Actions ▾”, plan is opened with “Top view”, and for a selected item the arrows are at the bottom of the screen in `#mapPad`)

- **How the user names the sides of the storage cage (parts warehouse):** “front side” means the grid with the gate, when looking at the warehouse from outside (on the plan, the right-hand grid, x = `cage.w`); “solid wall” means the left wall (on the plan, the left side, x = 0, opposite the gate). Therefore, standing outside and facing the gate, the solid wall is straight ahead behind the cage, the wall with the window (top of plan) is on the right, and the grid without a gate (bottom of plan) is on the left. Use these terms when speaking with the user.
- The map (server, Dec 12): cage 4100 × 6000, gate on the right, 2300 from the top wall, width 900; room 12000 × 8500; window 3550 + 1430 (550 mm behind the warehouse); alarm button 5300; door to inner warehouse 6180, width 900 (1200 between the window and the door).
- Data: `sklad_kv`, key `sklad_map_v1` (its own sync in `map.js`: `mapPull` / `mapPush`, writes with `updated_at` validation; on device: `sklad2_map_v1`). Not included in `SYNC_KEYS` or backups.
- `{ v, cur, layouts: [{ id, name, hall:{w,d}, cage:{w,d,h, door:{side:"s"|"e", off, w}}, racks:[{id,name,x,y,rot,w,d,h,shelves:[mm from floor]}], pallets:[{id,name,x,y,rot,w,d}] }] }`. All measurements are in mm, grid step 50 mm, `x,y` are the top-left corner on the plan, `rot` is 0/90/180/270.
- Room (`hall`) is a rectangle; parts warehouse (`cage`) is in its upper-left corner: room walls are at the top and left, gray (galvanized) mesh is on the right and bottom. The gate is in the middle of the right-hand mesh (default offset from the top wall = (depth − 800) / 2, width 800; can be moved downward); hinges are on the left when viewed from outside (at the front edge), and it opens outward. Mesh and gate are gray: bars plus a tubular frame. Pallets are in front of the mesh.
- Racks are labeled with letters A, B, C…; shelves are numbered from the bottom: 1, 2, …; the front side of each rack is shown as a dark strip. Pallets are P1, P2…
- Layouts: one current layout (`cur`) plus drafts (copies); a draft can be made current.
- Planned next: an address such as “A-3-2” (rack-shelf-position) on the Warehouse card, in orders, and on labels; map search; when stock arrives, a suggestion showing where boxes of that part were located in the most recent layout.

## Inventory (menu item, hleb only)

- The “Inventory” tab in the header (address `#inv`) → the list of inventories on the left, “+” creates a new one with a date. An inventory keeps its own snapshot of 1C (items and stock at the moment of creation, no repeats of code + name). “⟳ Refresh from 1C” takes the current 1C list; numbers already entered are kept.
- Table: Code / Name (from “Warehouse” if the item exists there, otherwise from 1C; models in the corner) / 1C / Warehouse. “Warehouse” is the actual quantity; empty = same as in 1C. A green row means more than in 1C, red means less, the difference is in the corner. Enter moves to the next row. Tapping “1C” / “Warehouse” in the header sorts: descending → ascending → as it was (“Warehouse” without a number = as in 1C); the choice is stored on the device.
- The add line works as in “Tracking”: pick a part (suggestions by Warehouse name, 1C and code; at the end of the suggestion line — the 1C stock from the inventory), enter what was just found — the number is **added** to “Warehouse” (found another box — add more). The magnifier on the left opens search over the table. The filter is the same as in “1C”.
- “Totals”: “Write off” (more in 1C) / “Issue” (more in fact), a difference threshold in pieces, “⬇ Excel”. “To tracking” (for “Write off”) creates a request for today with the comment “Inventory write-off”; if such a request already exists for today, its list is replaced. It does not leave the inventory; the button shows “✓ Request № N created/updated”.
- The inventory does not change 1C stock: write-offs in 1C are made manually.

## Knowledge Base (`/baza/`)

- Cells on the left (like requests in “Tracking”), the files of the selected cell on the right as rows (type icon, name, size); two screens on a phone. Search by cell name and file name.
- Tapping a file opens a full-screen viewer (`view.html?cell=…&path=…`): on a PC in a new tab, in the Home Screen app in the same window (a “‹” button goes back to the cell; on iPhone a new tab would open in Safari without a login).
  - Excel — data without formatting and without pictures: a grid with column letters and row numbers (frozen), merged cells, sheets as tabs at the bottom. Up to 20,000 rows per sheet. SheetJS does not read pictures, so they are taken from the file itself (zip, JSZip): floating ones (`xl/drawings`, anchored to cells), in-cell pictures of new Excel (`xl/metadata.xml` + `xl/richData`), in-cell pictures of WPS (`DISPIMG`, `xl/cellimages.xml`). On sheets with pictures, column widths and row heights follow the file. EMF/WMF pictures are not shown by browsers.
  - Word — page by page (docx-preview); on a phone the page is fitted to the screen width. Word shapes (arrows, frames) are not shown — save as PDF for those.
  - PDF and pictures — in the browser with its own viewer (a one-hour link, `createSignedUrl`); in the Home Screen app and offline — in the same window (pdf.js).
  - Zoom affects only the content, like Ctrl + wheel: Ctrl + wheel / pinch on a touchpad, two fingers, on a PC the buttons − 100 % +. Sideways: a scroll bar, Shift + wheel, dragging with the mouse.
- hleb: “+” — new cell; “⋮” — rename / up / down / delete (with its files); “+ File” (several at once); each file has ↑ ↓ ⬇ 🗑. boss and sklad can only view (no buttons; they can download through the browser viewer — decided on Nov 6).
- Formats: .docx, .xlsx, .pdf, .png/.jpg/.webp/.gif. Old .doc/.xls must be re-saved as .docx/.xlsx.
- Server permissions: `kb_cells` and the `kb` bucket are readable by everyone logged in (the shift worker only in a password session), and only `app_login() = hleb` can change them.
- Opened files are kept in the browser cache (`sklad2-kb-files`), the list of cells on the device: what was opened earlier is visible offline.
- Files: `common.js` (shared), `app.js` + `style.css` (the list), `view.html` + `view.js` + `view.css` (the viewer).

## Working with the project

- Replies to the user are very short and dry; tasks one at a time.
- **The repairer and mover screens (`/zakaz/`, `/nomera/`) are phone-only** (decision of Dec 20: they have no PCs). The PC view is not polished or checked unless the user asks separately.
- New design changes are shown first as renders / screenshots; tests come at the end, when the user has approved everything.
- To the site (push to `main`) — only on the user's command (“send”). Until then, local commits. While editing, run only the relevant tests; one full run before sending.
- The assistant pushes to GitHub: `git push -q origin HEAD:main`. The server picks up the update within 2 minutes.
- Before committing a css/js change run `./stamp.sh` (the `?v=` marks; otherwise Safari takes old files from its cache).
- `service_role`, the database password and personal tokens must not go into the chat or the repository.
- Tests live in the repository: `node tests/run.js` (Playwright, an in-memory fake server — `tests/fake-server.js` and `tests/fake-auth.js`; instead of pauses use `quiet(p)` from `tests/helpers.js`: it waits until the page stops changing (at most 3 s); the real Supabase is never touched). Covered: requests and quantities, merging edits from two devices, stub codes, two tabs, filters, inventory, shift worker, header, repairer orders (building, permissions, status, transfer to tracking), keywords, “Accounts” (table, access to sections), profile window, Knowledge Base (Excel with pictures, roles). Run before every push of code changes.

## Important fixes

- Oct 18 — the “Parts / Consumables” sections were merged into `parts`; warehouse names were restored from the v1.6 backup.
- Oct 22 — starting lists were removed from the code (a new device takes the server data); supabase-js and fonts are local (no white screen from a CDN without a VPN); version log by time; rights removed from `anon`; QR for 72 hours.
- Oct 26 — model 9Bot of `AB.` codes is no longer confused with the year in the name.
- Oct 28 — the abrasives recount of Oct 27 was lost: the computer could not merge the inventory for 2.5 hours (“data diverges”) and sent nothing. Fixed by merging per item, without the database, and with an error on memory overflow.
- Oct 28 — copies “Hygienic insole” ×14, “SOYUZSPEC suit 56-58” ×11 and others: the merge glued together different goods with the same stub code (Oct 22). Fixed; the copies in 1C were deleted (911 items).
- Oct 30 — two tabs on a PC lost edits: a tab did not see that the other had pulled a phone edit from the server and sent its own old copy. Fixed.
- Oct 30 — the warehouse QR login was removed (button, kiosk mode, `#today`, the `qr-login` function, the `sklad_qr` table).
- Nov 6 — the “Knowledge Base” (`/baza/`) was added.
- Nov 6 — “Purchase requests” were removed from the app (`/zayavki/`); on Nov 30 also on the server: tables `requests`, `request_items`, `request_views`, `catalog_items`, `item_history`, `status_history`, their functions and the rules of the `photos` bucket (the bucket was emptied; it is deleted in Storage).
- Nov 24 — repairer parts orders: role `repair`, `/zakaz/`, an “Orders” tab for hleb.
- Nov 24 — search keywords for warehouse items.
- Nov 24 — repairer profile (login, name, photo); test account dan.
- Nov 24 — login and password case does not matter at sign-in; “Accounts” for hleb; repairers alex, ivan, lev.
- Nov 24 — orders: status “Picking” with confirmation of the repairer's edits, order deletion for hleb.
- Nov 30 — the 1C stock in inventory suggestions; copy / cut / paste of unchecked request items.
- Nov 30 — a copied code (tap on the code) is highlighted bright green until a tap outside its cell or until another code is copied.
- Dec 5 — variant B is live on the site (variant A is the `variant-a` branch): 5.0 groups (`group`, the list is `WH_GROUPS` in `uchet/js/search.js`); “Parts | Consumables” and the `kind` marks were removed (84 marks cleared; a copy with them is `backup_20261205_kv`); repairers get the groups and all scooter items. `kind` is gone from the code; “Consumables” is now a category (`cat = cons`).
- Dec 5 — one-off: 27 YGW 5.0 items from the 1C nomenclature (user screenshots, Wind 5.0 groups) were created in “1C” and “Warehouse” with stock 0, linked by code; they have a group (`group`) right away.
- Dec 5 — each model has its own groups: the field `groups` = {"YGW 5.0": group, "YGW 4.0": group} (it was a single `group`, moved to `groups["YGW 5.0"]`); the edit window has a group choice for each model of the item. 4.0 groups follow the 1C nomenclature Wind 4.0 (user screenshots); at the user's request the 4.0 groups “Saddles” (→ “Other”), “Footboard” (→ “Frame”), “Charger” (→ “Battery”) were removed; bits T-20/T-25/T-27/T-40 (both)/T-45 are not put into 4.0 groups (user's request). 41 items from the screenshots were created in “1C” and “Warehouse” with stock 0; items from the 4.0 folders got model 4.0 and category “Scooters”; 4.0 items not from the screenshots went to “Other”. The 5.0 group “Rest” was renamed “Other”, and merged with “Other” for 4.0; “Other” is last in the group list. The data copy before this is `backup_20261205b_kv`.
- Dec 5 — group editing (hleb only): on “Warehouse”, a model with groups has a “Groups ▾” button (shorter than the former “All groups”) and a ✎ next to it: a window with the list of groups — rename (items change too), order ↑↓, add (goes before “Other”), delete (only an empty group; with items ✕ is inactive). The lists are in the warehouse data `groupLists` ({model: [groups]}; with no list the initial `WH_GROUPS` from `uchet/js/search.js` applies), undone with ↶; repairers get them through the catalog (`groupLists`, put there by the trigger `sklad_catalog_rebuild`).
- Dec 5 — one-off: 20 items “Scooters / no model” got a model from the codes of the Knowledge Base catalogs; “Rest” had no matches with the catalogs.
- Dec 5 — in the category lists (“Warehouse”, “1C”, the repairer's “Warehouse”) — the number of items at the end of the row (in “1C” without the “Stock <” filter).
- Dec 5 — “Warehouse” → Scooters: “Parts | Consumables”; fasteners were sorted by hand.
- Dec 4 — repairer “Request | Warehouse”: the warehouse with stock and a filter, view only.
- Dec 6 — an item can have three models: fields `model`, `model2`, `model3` (writing — `setItemModels`, reading — `modelsOf` in `search.js`; the “no more than two” limit was removed in the 1C windows too); `sklad_catalog_list` returns `model3` (migration `catalog_list_model3`).
- Dec 20 — label printing (`uchet/js/labels.js`): the old “🖨️” on every part and `printLabelsV2` were removed. One 🖨 button on “Warehouse” → a set: parts (search, “checked in the warehouse”, “⋮ → Add to print set”), each with the number of labels per size; the set is kept on the device (`sklad2_labels_v1`). A4 sheets with cut lines, QR (if the part has one), name, code, model, “In box” on large ones. Only `#printArea` is printed (`body > *:not(#printArea)` is hidden). The part menu “⋮” — a list with captions (PC) / a bottom window (phone). (The sizes were later replaced by the five sizes below, see “Recent changes”.)
- Dec 20 — part QR codes (`uchet/js/qr.js`, libraries `lib/qrcode-generator-1.4.4.js`, `lib/jsQR-1.4.0.js`): a “Warehouse” part of the category “Scooters” has a permanent QR `SK:<code>` — one for all boxes and crates; the box number and the date are not in it. No QR for: a 1C stub code, a code shared by two warehouse items, Cyrillic letters in the code. “Warehouse” → the QR icon by the code and a row-menu item → a window with the QR. Scanning: a Bluetooth / USB scanner in keyboard mode (+ Enter) — recognized by typing speed, physical keys are read (the Russian layout does not interfere); camera — a button by the “Part” field. In an open request a scan opens the quantity window (a new part is added on “Done”); after the camera — the camera again.
- Dec 20 — request list: search field, “History”, a round “+”; groups “Today / Yesterday / Earlier”, row “№N · time/date · N items · foreign author as a tag · comment”; a ring “counted K/N” (all — ✓) instead of a dot; actions (hleb): PC — “⋯” on hover or right click, phone — long press → bottom window. Login: login and password in one card, an “eye” on the password, “Remember on this phone” as a switch; “Access not enabled” — a lock, “Signed in as …”, “Check again”. Tests print progress in %.
- Dec 20 — the foreman (`foreman`) is now like a repairer: `Auth.access` — crew; own orders in `/zakaz/`, “Warehouse” (catalog), “Numbers”, a bottom bar Request / Warehouse / Numbers; tracking, other people's orders (hleb's “Orders”) and the Knowledge Base are closed. In the database: `app_orders_staff()` — only hleb and the boss; the policies for orders, avatars, order photos, `sklad_kv`/`sklad_kv_log`, the Knowledge Base — the foreman is in the list with repair/mover. In “Accounts” the foreman got “Photo”; “Warehouse” — only with “Order”.
- Dec 20 — “Warehouse” and “1C”: search is in the control line (`.search-bar.in-head`), the counter and ‹ › ✕ appear only when something is typed; stock by color (`qtyLevelCls`): 0 — red, less than “In box” — yellow (both in “Warehouse” and “1C”). A full redesign of these tabs was postponed — the idea with renders is in `docs/ideas/2026-12-20-sklad-1c/`.
- Dec 20 — map: one large view “Plan / 3D / Front” (`mapSetView`, remembered in `sklad2_map_view`; a new crate opens in “Front”), “+ Add ▾” (rack, pallet, ½), “⋯” (draft, rename, make current, delete draft); on a phone the “Actions” and “Plan” buttons were removed. Map tests: `mapBtn` / `mapView` in helpers.
- Dec 20 — “Orders” (hleb) in the new look: search, groups New / Picking / Done / Cancelled, status as a tag; in an order — a header (name, when, cell, ⟳ with “!”, “⋯” — cancel / delete order), steps New → Picking → Done, ✓ as the first column (collected ones are green), on a phone rows as cards and “Transfer to tracking” at the bottom. Knowledge Base: search field, cells with a folder, file count and date; one “⋯” for a cell and for a file (an action window: open, download, up/down, delete); on a PC files can be dragged with the mouse.
- Dec 20 — “Tracking” windows in one style (`.uw-box`): title and ✕ on top, one large button at the bottom; a confirmation is text, a red “Delete”, a text “Cancel”. Redone: request comment, delete confirmation, “1C item” and “Add to warehouse” (in groups, like “Part”), issue history, new inventory, “Totals” (Excel / To tracking), order changes (“Later” → ✕), “What is this part?”.
- Dec 20 — an audit of all screens by role (hleb PC/phone, foreman, boss, repairer, mover, Knowledge Base; light and dark theme): buttons and fields are now in IBM Plex (the browser used Arial), codes — IBM Plex Mono, the small font was raised to 11 px; on a phone all “Tracking” and “Knowledge Base” windows slide up from the bottom (`body.sheets`); windows do not go under the Dynamic Island (safe-area padding); no gray strip at the bottom of an iPhone (the dimming shadow goes past the edge, the background is on `html`); “Transfer” in the new style; “Stock” on a narrow phone is in the “⋯” of the “1C” tab; “Issue history” — dates do not leave the window; the repairer's “Warehouse” has no empty gap above search. Pressing all buttons (~190 on 18 screens) found no dead ones.
- Dec 20 — new “Tracking” windows: “New request” from the bottom — “Today / Tomorrow / Another date” (only hleb picks the date) and “Request №N · weekday, date”; the “Add / Write off” window was removed — on a PC − / + in the row change by 1 at once (− on 1 piece removes after a question), a click on the number opens the quantity window; “Part” (editing a warehouse item) — groups Basic / Where to search / Box / Photo, the size as three fields L / W / H, photos as tiles; “1C stock” — a card for the warehouse (what was loaded and when — for “Farm” the time is in `onec.importedAt`, “File…”), “Compare stock” and “Transfer” are in the “⋯” of the “1C” tab; “Save history” — a timeline by day, filters All / Additions / Deletions / Quantity, details on tap. Dead CSS (count-merged, file-input, t-num) was removed.
- Dec 20 — a “Tracking” request in the new look. PC: ✓ · Code (click copies) · Name · 1C · − Qty + · 🗑 on hover, header “Request DD.MM · N items · counted K”. Phone: cards by model (✓ · name, the code under it — a tap copies · the number and “1C N”), “Check all”; a long press (~0.45 s) on the number opens the quantity window from the bottom (− / + / +5 / +10 / +25, “Done”, “Remove from request”); scrolling and a short tap do not open it.
- Dec 20 — hleb also enables “Numbers” / “Orders” / “Warehouse” / “On” for the foreman and the boss in “Accounts” (server: `app_orders_staff()` in the order policies, `plate_jobs_*` by the `nomera` flag); the header in the dark theme is lighter (`--head-bg`); the main checkbox in the header of the “counted” column — check all / uncheck all.
- Dec 20 — “Accounts”: a wide table with the switches “Numbers” / “Order” / “Warehouse” / “Photo” / “On” per person; the job title sets the starting set. The profile window was redone, auto-sync is no longer turned off.
- Dec 4 — job titles Repairer / Electronics technician / Mover (when creating an account and in the card); links to the apps in “Accounts”.
- Dec 1 — a “?” on an order photo: name the part so it goes to tracking.
- Dec 1 — a repairer order can be transferred to tracking again.
- Dec 1 — the numbers and order of tracking requests follow the request date (before — the creation time).
- Dec 1 — one-off: 77 fastener items from “Consumables” were moved to “Scooters” with a model by the codes from the Knowledge Base catalogs (4.0 / 5.0 / 9Bot; two models if in two catalogs); the models were duplicated in 1C. No rules for the future. Previous versions are in `sklad_kv_log` (Dec 1, 07:06 UTC).
- Nov 30 — a part photo in a repairer order.
- Nov 30 — own server in Russia (ADMAN, z53716.adman.cloud): the site + a proxy to Supabase, updating from the private GitHub; the repository is private, github.io and Cloudflare were removed. The backup tables `backup_20261124_*` were deleted.
- Nov 30 — in hleb's order the part model is before ✓, the name is smaller on a phone; “Cell” (box number) — hleb types it, the repairer sees a tab on the card.
- Nov 26 — “Partial” is set automatically on “Done” when under-issued; in hleb's order “Qty” instead of “Asked / Issued” and “collected” checkboxes; the repairer has a model filter for suggestions; the request number and date are in the header (on a phone), without “Draft” for a draft.

## Plans and open questions

- Delete the (empty) `photos` bucket in Supabase → Storage — the user does this.
- Change the weak passwords of the main accounts and the server's root password — the user does this.
- A daily database backup on the own server — on request (the free Supabase most likely has no backups of its own).
- If the proxy to Supabase stops working — an own Supabase on the ADMAN server (4 GB is enough).
- In the “+ to warehouse” window, tapping a model could replace the filled-in one instead of adding a second — on request.
- In past and other people's requests (no input line) there is no search inside the request — on request.
- ≈ 42 English item names in the warehouse are not from the backup — rename if desired.
- Check on a phone: the numeric keyboard in the quantity window, PWA style refresh after a restart.

## Recent changes (Dec 21–23, 2026; carried over from the earlier Russian notes and extended)


- **Dec 21 — label printing.** Five sizes from the user, cm: 5.5×2 · 8.5×3.2 · 9.7×4 · 12×6 · 14.3×6.4 (`LABEL_FORMATS` in `labels.js`; titles: “Container small / medium / medium 2 / large”, “Gray box”). Layout mode “Mixed” (default, “Вперемешку”): auto-packing `packLabels` puts labels of different parts and sizes in rows on one sheet, tallest first, each label into the first row with enough width; sheet preview and “filled N%” in the window. Mode “One size per sheet” (“Один размер на лист”) is the plain grid. The mode is remembered on the device (`sklad2_labels_mode_v1`). Cut rows first, then labels. Printing is on a regular printer for now; thermal printer later. Large labels (12×6 and 14.3×6.4) use 24 pt name / 16.5 pt code, models stacked bottom right; the three small ones have a trapezoid frame (inset of the side lines at the top / at the bottom / bottom line, mm: 2/2/2, 2/3/3, 3/4/4; large container 5/6.5/5.3; gray box has no frame); QR sizes 1.5 / 2 / 2.5 / 4 / 4 cm. Rendered samples are in `docs/labels/v2/`.
- **Dec 21 — device notifications (Web Push).** Server in Supabase (project `zayavki`): tables `push_subs` (device addresses; only hleb can write for now) and `push_config` (VAPID keys; no policies, so not reachable from the browser), Edge function `order-push` (actions key / order / test), trigger `parts_orders_push` on `parts_orders` when `sent_at` appears → push to the admin “New order · Name · N items”; the trigger secret is in Vault (`push_hook`). Client: `push.js` (`window.Push`: state/enable/disable/test), `push` and `notificationclick` handlers in `sw.js` (if the app is focused the notification is silent and closes after 4 s), the “Order notifications” row in the admin profile (`orders.js`: `pfPushRefresh`), link `/uchet/?ord=<id>#orders` opens the order (`ordDeepLink`). iPhone: only from the Home Screen icon. Step 2 (repairers get status changes) is not done: it needs the `push_subs_own_insert` policy changed (now hleb only), a second trigger on status change, and a row in the `/zakaz/` profile.
- **Dec 22 — QR scan in “Warehouse” (done).** Camera button `#whScanBtn` at the end of the Warehouse search line (`searchBarHTML("wh")` in `core.js`). The camera (`qr.js`) has two modes (`camMode`): `"ticket"` — issue into the open Tracking request (quantity window) and `"wh"` — a part in the Warehouse; nothing goes into the request. The scan result is handled by one function, `whScanShow(item)` in `qr.js` (it now opens the part card). A keyboard scanner (Bluetooth / USB) on the Warehouse tab gives the same result.
- **Dec 22 — scan limits and postponed items.** QR codes exist only for “Scooters” parts; 40 parts with Cyrillic in the code and 9 duplicate codes cannot get a QR (idea: put the code into the QR with percent-encoding; old `SK:…` labels would keep working). “In box” and size are filled for only about 5% of parts. Postponed by the user: QR with Cyrillic; scan in Inventory and on receiving; QR for the other categories; thermal-printer labels; the “Box 8×6 cm” label.
- **Dec 22 — part edit window (Warehouse, hleb).** Section “About the part” (“О детали”) made of three separate gray zones: “In box” + “Size, mm” (`box`, `dims`), “Weight per piece” (`weight`, grams, a number with a comma; “гр” is appended after the number automatically — `whUnitNumber` / `whUnitText` in `warehouse.js`), “Target value” (`targetQty`, a separate setting, not part of the weight). The headings “Box” and “My guide” were removed.
- **Dec 23 — Warehouse part card redesigned from the user's sketch, desktop only** (≥ 900 px; `whPhotoRowHtml`, `@media` block at the end of `uchet/style.css`); phones keep the previous card (`whPhotoRowHtmlNarrow`), to be decided later; the list re-renders when the window width crosses 900 px. Desktop: top row code | box | target value (`targetQty`) | 1C stock | ⋮; bottom row name (with the green second name) | a column of three cells “model(s) 4.0 | 5.0 / weight / QR” under the “box” column | photo. One or two photos share the same cell (it does not grow). Without a photo the name takes the space under “box” and target value, the column goes under stock and ⋮. Weight is shown in the desktop row too (from the sketch). The QR icon is in that column, not next to the code.
- **Dec 23 — label printing from iPhone “shifted”** (example: PDF “Пример поехавшей печати”: Letter instead of A4, ~15 mm margins, header/footer, 15 pages instead of 4; right-hand labels clipped, large ones cut between pages). Cause: the sheet field was fixed at 200 × 281 mm “no margins”, and Safari on iPhone ignores `@page`. Now the field depends on the “Sheet” switch in the print window: **No margins** (“Без полей”) — PC, A4, set “Margins: None” in the print dialog, field 200×281 with an 8 mm offset; **With margins** (“С полями”) — phone and printing with default margins, field 176×240 mm (fits both Letter and A4 under iPhone margins). Default: touch devices “With margins”, PC “No margins”; the choice is remembered (`sklad2_labels_paper_v1`). The “one size per sheet” grid is computed from the field (`labelGrid`); sheets never split labels or rows (`break-inside: avoid`). iOS header/footer (date, address, page numbers) cannot be turned off; they are printed in the margin and do not touch the labels. The test “print: sheet field…” prints through Chromium with iPhone geometry (Letter and A4) and compares the PDF page count with the number of sheets. In landscape the field does not fit (~190 mm of height), so print in portrait at 100% scale.
- **Dec 23 — Warehouse opens faster and does not reload photos.** Before: on every switch to the tab the list (1037 cards, ~2 MB of HTML) was rebuilt — about 4–8 s on a phone-class CPU (×4 slower), 2.6 s of that was row layout; photos were new elements fetched again (and the `part_photos` bucket sends `Cache-Control: no-cache`). Now: (A) `renderWhRows` remembers each row's HTML (`tbody._whRows`) and the elements themselves (`_whEls`): the same set of rows stays in the page and only changed rows are replaced (up to `WH_PATCH_MAX` = 40), otherwise a full rebuild (filter, search, window-width change); (Г) `.wh-ph-grid { content-visibility: auto }` — off-screen rows are not laid out; the row menu “⋮” moves into `<body>` when opened (`placeRowMenu`), so it is never clipped. Measured (1037 cards, ~350 photos): switching to Warehouse on a phone-class CPU 4.4–7.6 s → 0.26–0.48 s to JS (0.36–0.63 s to frame), on a PC 0.5 s → 0.05–0.1 s; editing one part 743 → 113 ms (PC 116 → 13 ms); photos are not reloaded (0/346 → 346/346). Placeholder row heights were measured (phone 132 / ~91 px with / without photo, PC 154 / 122) — with wrong values the page jumps.
- **Dec 23 — “Models in suggestions” window** (“⋯” in Tracking) shifts itself to fit the screen wherever the button is (`keepOnScreen` in `consumption.js`).
- **Dec 23 — photo cache on the device** (`search.js`: `photoLoad`, `photoWarmUp`, `fillPartPhotos`). File names in `part_photos` are unique (`wh/<time>-<random>.jpg`, `upsert: false`), so the bytes of a path never change. Photos are therefore kept forever in the browser's Cache Storage (`sklad-part-photos-v1`, key `https://photo-cache.local/<path>`) and shown as blob: links: after closing the tab or restarting the app no network is needed (measured: 347 storage requests → 0; first photo on screen 2.4 s → 0.66 s). Only photos near the screen are loaded (IntersectionObserver, 900 px margin, at most 4 downloads at once, temporary links requested in one batch per 40 ms). 4 s after the first render `photoWarmUp` quietly downloads the rest (2 at a time; skipped on data-saver and 2G/3G; paused while the tab is hidden; ~10 MB once per device) and removes cached photos that no part uses any more. Without Cache Storage it falls back to the old temporary links. The cache is per browser and per Home Screen icon. The repairers' app (`/zakaz/`) uses the same loader (`fillPartPhotos`), so it benefits too. Test: “part photos: cached on the device…” — note that `page.waitForFunction` does not wait for an async function, so tests poll instead. Not done: the `Cache-Control` header of `part_photos` (almost unnecessary now).
- 26.12 — этикетка «Лист A4» (`wA4` в `LABEL_FORMATS`, `labelSheetHtml`, `labelFitTitle` в `uchet/js/labels.js`; блок «Лист A4» в конце `uchet/style.css`): одна этикетка на весь лист (размер — рабочее поле выбранной бумаги: 200×281 или 176×240), по эскизу пользователя: название жирно и крупно по центру, на 14 мм от верха (шрифт подбирается от 80 до 24 пт настоящей версткой, чтобы любое название, в том числе очень длинное, влезло и не заходило на QR), под ним версия самоката («4.0», «4.0 \| 5.0», «9Bot»: без «YGW»), QR 10×10 см (вместе с белой рамкой) по центру, низ — на 16 мм от нижнего края поля. Кода детали и рамок на ней нет. Если у детали нет QR — только название и версия. В окне печати — шестой счётчик «Лист A4».
