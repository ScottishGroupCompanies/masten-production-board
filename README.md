# Masten Production Board

Shop-floor board for [Masten Fine Framing](https://www.mastenonline.com/) in Greenwood Village. Staff track one card per framed piece. A later automation can push verified Lifesaver orders in through the intake API. This version does not talk to Trello, Google Sheets, or Lifesaver.

## Run it locally

```bash
npm install
npm run dev
```

Open http://127.0.0.1:4471.

Copy `.env.example` to `.env.local`. Set `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` before signing in. The board still builds if those are empty; the sign-in page says they are missing. Set `BOARD_FULL_ACCESS_EMAILS` to the comma-separated addresses that should have full access, and `BOARD_VIEW_ONLY_EMAILS` for Marketing. Leave the view-only list empty until those addresses are known. Do not commit real addresses. The first launch creates `data/masten.db` with the 16 lists, 50 labels, and 15 custom fields. It does not create cards. Attachments land in `data/uploads` until Cloudflare R2 or a Vercel Blob token is set. Large PDFs and photos upload straight to that storage. See [Upload a large PDF or photo](#upload-a-large-pdf-or-photo).

Sign in with Clerk. A verified email has to be on one of those lists, or already stored in the users table. Anyone else sees a page that asks them to talk to Jenny.

Optional shop-floor sample cards (not for the live database):

```bash
npm run db:seed:demo
```

That adds demo people `avery.chen@masten.test`, `jordan.hale@masten.test`, `priya.nandakumar@masten.test`, and `luis.ortega@masten.test` with full access. The command refuses to run against a remote database unless `ALLOW_DEMO_SEED=1`.

Reset the local database (stop the dev server first, the file is open while it runs):

```bash
npm run db:reset
npm run dev
```

## What the board contains

Lists, labels, and custom fields are the live board export in `src/data/live-board.json`: 16 lists in shop order, 50 labels with their Trello colors, and 15 custom fields. The shop dropdowns now live inside Materials. DO (Quantity) is a number. The other fields use the board’s exact dropdown options.

Each material has one status. The old Shop Status dropdown is part of that same list. Spelling variants that mean the same thing share one option (On Order, on_order, and Ordered are all Order Placed; VERIFY, Check Stock, and STATUS ? are Pending; every B.O. spelling is Backorder). The app does not read Google Sheets. Statuses change when someone sets them in the UI or when the intake API receives them. A daily stock check (below) is how the mats-in-stock sheet and the fillet sheet update existing cards.

Database setup copies a saved Shop Status onto that material, replacing the inventory status, then clears the Shop Status value so it is not stored twice. Glass and foam ordering statuses become In Stock. A discontinued mat that is not physically here becomes **Discontinued – not in stock, needs attention**. If Shop Status was blank, the inventory status is kept. When intake sends both `stockStatus` and `shopStatus`, `stockStatus` wins. `shopStatus` is used only when `stockStatus` is omitted.

Frames start as **To Order** until someone marks that frame **In Stock**. Fillets and mats follow the sheets you post. Glass (`glazing`) and foam (`backing`, also accepted as `foam`) are shown on the card. A To Order or Order Placed status on glass or foam is stored as In Stock, and those lines never appear in To order. A discontinued mat never appears in To order. If it is not in stock it is flagged **Discontinued – not in stock, needs attention**.

Six unused lists are removed during database setup, and cards that are in those lists are deleted. Nothing else is deleted. The names David used, and the names stored on an older board, are:

| David’s name | Stored name |
| --- | --- |
| Measure Stack | Measure Stacked Frame |
| Past Due Priority | Past Due - PRIORITY |
| Reed Projects | Reed Projects |
| New List | New List |
| Text Message | Text Messages |
| Estimate/Quote | Estimates/Quotes |

On Order Sheet, Verify Mat Before Ordering, and On Spreadsheet are not created. If a database still has one of those columns and it has no cards, setup deletes the column. If it has any card, including an archived card, setup leaves the column and the cards and writes a log line naming the column. Those three names are still material statuses. They are not board columns.

`Jersey Re-Do's` and `Jersey Reduce` are renamed to **Re-do's**. The list id stays the same, so cards remain in that column.

`New Work Orders` is renamed to **Verified Orders**. Orders only reach this column after they are verified. The list id and position stay the same, so the cards stay in that column and the shop order of the other columns does not change. Intake, the order list filter, history import, and Lifesaver status sync still accept `New Work Orders` as a name for this column. A Trello card whose list is New Work Orders lands in Verified Orders. A fresh database creates the column as Verified Orders.

A card title is `Customer W.O.##### Inv.##### (n/m) size phone`. The board refreshes about every 4 seconds, so a change one person saves shows up for everyone else without a reload.

## Environment variables

| Variable | Local | Production |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | unset | Cloudflare account id. Required with the two D1 variables below |
| `CLOUDFLARE_D1_DATABASE_ID` | unset | D1 database UUID. Required |
| `CLOUDFLARE_D1_API_TOKEN` | unset | API token with D1 Edit. Required. Sent as `Authorization: Bearer` |
| `DATABASE_URL` | `file:./data/masten.db` if unset | Not required when the D1 variables are set. Optional Turso fallback: `libsql://...` or `https://...` |
| `DATABASE_AUTH_TOKEN` | unused | Only for the Turso fallback. `TURSO_AUTH_TOKEN` is accepted as an alias |
| `R2_ACCOUNT_ID` | unset | Cloudflare account id. Set with the three R2 variables below to store new uploads in R2 |
| `R2_ACCESS_KEY_ID` | unset | R2 S3 access key id |
| `R2_SECRET_ACCESS_KEY` | unset | R2 secret access key. Server only. Never send it to the browser or commit it |
| `R2_BUCKET_NAME` | unset | R2 bucket name |
| `R2_PUBLIC_URL` | unset | Optional `https://files.example.com` base. When empty, downloads use a short-lived presigned GET |
| `BLOB_READ_WRITE_TOKEN` | optional; files stay in `data/uploads` | Vercel Blob token. Required only when R2 is unset. Keep it so existing Blob files still open |
| `INTAKE_API_KEY` | `dev-masten-intake-key` if unset | long random key. Required, no default |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | required to sign in | Clerk publishable key. Missing keys fail at sign-in, not during the build |
| `CLERK_SECRET_KEY` | required to sign in | Clerk secret key. Server only. Read at runtime |
| `BOARD_FULL_ACCESS_EMAILS` | optional | comma-separated verified emails with full access |
| `BOARD_VIEW_ONLY_EMAILS` | optional, empty if unset | comma-separated verified emails with the Marketing view-only role |

Copy `.env.example` to `.env.local` for local overrides. Do not commit `.env.local`.

## Deploy on Vercel

Vercel is no longer the live host. `board.mastenonline.com` is the Cloudflare Worker `masten-production-board`. Do not deploy this app to Vercel. The notes below describe the database and storage the Worker still uses.

The board starts empty of cards. Migration creates the 16 lists, 50 labels, and 15 custom fields. It copies `BOARD_FULL_ACCESS_EMAILS` and `BOARD_VIEW_ONLY_EMAILS` into the users table when those addresses are not already there, and it does not print the addresses. It does not insert cards. It does delete cards that are still in the six retired lists above, and only those cards. It also deletes On Order Sheet, Verify Mat Before Ordering, and On Spreadsheet when those columns are empty. A card in one of those three columns is not deleted. On a database that already has a list named New Work Orders, that row is renamed to Verified Orders. The list id and position are not changed, so every card in the column stays there. If a Verified Orders row was also created, its cards are moved onto the original list and the extra row is removed. Running the migration again does nothing to that column once the stored name is Verified Orders. People already in `users` stay. Old password hashes stay in the table and are not used.

1. Create a Cloudflare D1 database (dashboard, or `npx wrangler d1 create masten-production`). Copy the account id and the database UUID.
2. Create a Cloudflare API token with Account permission **D1 Edit**. A read-only token cannot create tables or write cards.
3. Create an R2 bucket and an R2 API token with Object Read & Write on that bucket. Put the four `R2_*` values below in the Vercel project. Add the [bucket CORS](#r2-cors) so the browser can PUT.
4. Keep the existing Vercel Blob store connected (`BLOB_READ_WRITE_TOKEN`) so attachments already stored in Blob still open and can be deleted. New uploads go to R2 once the four R2 variables are set. Blob is required in production only when R2 is not configured.
5. Set these environment variables for Production (and Preview, if you want preview to boot):

```bash
CLOUDFLARE_ACCOUNT_ID=your-account-id
CLOUDFLARE_D1_DATABASE_ID=your-database-uuid
CLOUDFLARE_D1_API_TOKEN=the-d1-edit-token
R2_ACCOUNT_ID=your-account-id
R2_ACCESS_KEY_ID=the-r2-access-key-id
R2_SECRET_ACCESS_KEY=the-r2-secret
R2_BUCKET_NAME=masten-attachments
# Optional. Leave unset to serve R2 files through /api/attachments.
# R2_PUBLIC_URL=https://files.example.com
BLOB_READ_WRITE_TOKEN=the-vercel-blob-token
INTAKE_API_KEY=a-long-random-key
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_...
CLERK_SECRET_KEY=sk_test_...
BOARD_FULL_ACCESS_EMAILS=person@example.com
BOARD_VIEW_ONLY_EMAILS=
```

`DATABASE_URL` is not required when those three Cloudflare variables are set. The Node.js server calls the D1 HTTP API (`/query` for reads, `/raw` for writes). Statements that must commit together are sent as one `{ "batch": [...] }` request, because that API has no interactive transaction. If the D1 variables are unset, a Turso `DATABASE_URL` plus `DATABASE_AUTH_TOKEN` still works.

6. Import the repo and deploy. The server runs the same migration when the database is new, when the setup version or the catalog changes, or when `BOARD_FULL_ACCESS_EMAILS` or `BOARD_VIEW_ONLY_EMAILS` changes. A later cold start reads one `meta` row and does not repeat that work.
7. You can also migrate from a machine that has the D1 variables, before or after deploy. This is safe to repeat and does not insert cards:

```bash
CLOUDFLARE_ACCOUNT_ID=your-account-id \
CLOUDFLARE_D1_DATABASE_ID=your-database-uuid \
CLOUDFLARE_D1_API_TOKEN=the-d1-edit-token \
BOARD_FULL_ACCESS_EMAILS=person@example.com \
npm run db:migrate
```

`npm run db:migrate` prints list, label, field, user, and card counts, and the names of any retired lists it deleted. A new production database should report `cards 0`. Run it with the D1 variables set if you want the column cleanup before the next deploy. The same cleanup runs during that migration, so a normal Vercel deploy does it with the project’s D1 credentials. No other lists or cards are touched. The New Work Orders rename is part of that migration (`instrumentation.ts` calls `ensureDatabase`, and `npm run db:migrate` calls it too). It is one update of `lists.name` on the existing row. Cards keep their `list_id`. After the migration is recorded for the current version and allowlist, another boot does not run it again.

SQLite on the local disk does not persist on a Worker. D1 speaks the same SQL over HTTPS. When `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET_NAME` are all set, new uploads go to that R2 bucket. Reads try R2 first. If the object is missing and `BLOB_READ_WRITE_TOKEN` is set, the attachment route redirects to the public Blob URL. If the token is unset, that request is a 404. The Worker does not copy files between stores. Deleting a card removes the object from R2 when R2 is configured and from Blob when the Blob token is set. A missing token for the other store does not fail the delete.

If those four R2 variables are unset, behavior is unchanged: production stores files in Vercel Blob, and a local run writes `data/uploads` (and Blob too, when the token is set). Reads try the local file first, then Blob. Setting only some of the R2 variables is an error.

Files the board or the intake API upload directly never pass through the function body. `src/lib/storage` is the only place that talks to R2 and Vercel Blob. Callers keep using the same upload target (`method`, `url`, `headers`) and the same storage key. An R2 PUT is presigned for 20 minutes and includes `Content-Type`. Do not send `R2_SECRET_ACCESS_KEY` or `BLOB_READ_WRITE_TOKEN` to the client.

### R2 CORS

Browser uploads PUT straight to R2, so the bucket needs CORS for the board origin. `upload_large_open.py` and other server-side scripts do not need CORS. In the R2 bucket settings, set a CORS policy like this (use the real board origin):

```json
[
  {
    "AllowedOrigins": ["https://board.example.com", "http://127.0.0.1:4471"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["Content-Type"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

Leave the bucket private. `R2_PUBLIC_URL` is optional. When it is unset, a signed-in request to `/api/attachments/:id` redirects to a 15-minute presigned GET. When it is set, inline views redirect to that public base URL plus the storage key, and Download still uses a presigned GET so the file is sent as an attachment.

Do not run `npm run db:seed:demo` against the production database.

## Deploy on Cloudflare Workers

The live site is `https://board.mastenonline.com`. The Worker name is `masten-production-board`. `wrangler.jsonc` binds that custom domain. The config does not set `workers_dev` to false, so the existing `workers.dev` hostname stays. A deploy that omits the custom-domain route can drop `board.mastenonline.com`. Do not remove it.

`npm run build` is still `next build`. The Cloudflare scripts package the Worker with `@opennextjs/cloudflare`.

```bash
npm install
npm run deploy:cf
```

`deploy:cf` is `opennextjs-cloudflare build && opennextjs-cloudflare deploy -- --keep-vars`. `--keep-vars` keeps variables and secrets already stored on the Worker. Put new secrets in the Cloudflare dashboard or with `npx wrangler secret put NAME`. Do not commit them. `npm run preview:cf` builds and opens a local Worker preview. `npm run build:cf` only builds.

Sign in to Wrangler as an account that can deploy Worker `masten-production-board` (`npx wrangler login`, or `CLOUDFLARE_API_TOKEN`). The account id on the live Worker is `b23259320ec1fdedc1c2b093886564a6`.

Clerk stays in `src/proxy.ts`. `@opennextjs/cloudflare` bundles that Next.js 16 proxy as Worker middleware. Do not add `src/middleware.ts`. Next.js 16 fails the build when both files exist.

The Worker does not use a D1 or R2 binding. It calls the D1 HTTP API (`CLOUDFLARE_D1_*`) and the R2 S3 API (`R2_*`). This deploy does not copy objects and does not change production rows.

`npm run build` and `npm run build:cf` do not need production secrets. Pages are dynamic, and this app reads env with `process.env[name]`. OpenNext copies the Worker env onto `process.env` before the proxy runs.

Runtime variables, same names as before:

| Variable | Required |
| --- | --- |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Yes, for sign-in |
| `CLERK_SECRET_KEY` | Yes, for sign-in |
| `CLOUDFLARE_ACCOUNT_ID` | Yes, with the two D1 variables |
| `CLOUDFLARE_D1_DATABASE_ID` | Yes |
| `CLOUDFLARE_D1_API_TOKEN` | Yes. D1 Edit |
| `R2_ACCOUNT_ID` | Yes, with the other three R2 variables |
| `R2_ACCESS_KEY_ID` | Yes |
| `R2_SECRET_ACCESS_KEY` | Yes |
| `R2_BUCKET_NAME` | Yes |
| `R2_PUBLIC_URL` | Optional |
| `BLOB_READ_WRITE_TOKEN` | Not required, and not a substitute for the file move below |
| `INTAKE_API_KEY` | Yes |
| `BOARD_FULL_ACCESS_EMAILS` | Optional |
| `BOARD_VIEW_ONLY_EMAILS` | Optional |

Local Worker preview reads Next env files. Create a gitignored `.dev.vars` with `NEXTJS_ENV=development` so preview loads `.env.local`.

### Files that are still in Vercel Blob

About 3,216 attachment rows (about 2,981 images and 235 PDFs) point at objects that are in Vercel Blob and not in R2. The live Worker has no `BLOB_READ_WRITE_TOKEN`. Those requests 404 until the bytes are in R2 under the same key the row already stores (`attachments.storage_key`). The board does not copy them during deploy.

Move, from a machine that has the Blob token and the four R2 variables. Do not delete the Blob objects until each R2 read succeeds. Do not change the attachment rows.

1. List the Blob store (`vercel blob list`, or the Blob API `list` with `BLOB_READ_WRITE_TOKEN`).
2. For each object, the pathname is the storage key (uploads were stored with no random suffix).
3. Download that object and `PutObject` it into the R2 bucket at that same key. Content-Type should stay the file's type.
4. `HeadObject` the R2 key. Leave the Blob object in place until that head succeeds.
5. Repeat until every `attachments.storage_key` is in the bucket. Keys that are already in R2 can be skipped.

After that copy, `/api/attachments/:id` redirects to R2 and the Worker does not need Vercel to stay up. Setting `BLOB_READ_WRITE_TOKEN` on the Worker would only redirect the browser at the public Blob URL, which still depends on Vercel Blob.

Also add `https://board.mastenonline.com` to the R2 bucket CORS origins so the browser can PUT new uploads.

## Intake API

Every call needs `Authorization: Bearer $INTAKE_API_KEY` or `X-API-Key`. Automated changes are logged as **Masten Orders bot**.

New cards land in **Verified Orders** unless `list` is set. Sending `list` as `New Work Orders` is the same column. Sending the same work order again updates that card and does not move it, unless `forceList` is true. The card's `(N/M)` and the Piece / of fields under Invoice # are the work order's place on that invoice: work order N of M distinct work orders, in ascending W.O. number. A new work order on an invoice renumbers every card on that invoice, including the titles. Sending a different `pieceIndex` for a work order that already has exactly one card updates that card instead of adding another. A `pieces` array can still make several cards for one W.O. Those cards keep their own piece indexes for lookup, and the title shows the invoice place.

Stock statuses are the single list in `STOCK_STATUSES` (`src/data/board-schema.ts`): In Stock, To Order, Pending, Order Placed, Here, Discontinued – not in stock, needs attention, plus the shop steps (On Order Sheet, On Spreadsheet, Order After Stretch, Mill Moulding, Backorder, Here & Joined, Here (Customer), Here (Metal Frame), Here Needs Join, Here Cut & Join, In-Stock Chop & Join, Readymade, Customer, Shared, Cut & Join, Joined, Stretched, Done, Reserved, DISC Here & Needs Joined, DISC In-Stock Cut & Join). Old labels still parse: `to_order`, `on_order`, `pending`, `Order Placed`, `VERIFY`, `B.O. / O.S.`, and the other spellings in `STATUS_ALIASES`. A material can also send `shopStatus` instead of `stockStatus`. A fillet is a material row of kind `fillet`. Payloads may still send fillets separately as `fillets` (a code, or a list of codes or `{ itemCode, stockStatus }` objects, on the order or on a piece). Those become Fillet rows. A `Fillet(s)` custom field is folded in the same way. `POST /api/intake/stock-check` still matches `filletsInStock` against those rows. If a frame status is omitted, it becomes To Order. If glass or foam status is omitted, it becomes In Stock. Mats and fillets stay Pending until a status or a stock check sets them.

`email` is stored on its own and shown as a mailto link. Customer phones are Cell, Home, and Work (`phoneCell`, `phoneHome`, `phoneWork`). A `phones` array of `{ "label": "Cell"|"Home"|"Work", "number": "..." }` is the same thing: each number is stored on the field matching the Lifesaver label. Sending one of those fields updates only that field. `phone` is still the single number on the card title. Omit `phone` and the title number stays as it is; a new card with no `phone` uses Cell, then Home, then Work, for that one title number. Older cards keep the number they already have in `phone`. The card shows that number in Cell, Home, or Work only when `additionalContact` names that one field. A bare number stays on the title and is not guessed into a field. Nothing is written until someone saves the card. A phone number in `additionalContact` that matches any of those stored numbers is dropped. `dimensions` fills the dimensions field (the same value as `size`). If both are omitted, the first size in the art description is used, such as `16x20`.

Optional `sbMat` is a boolean on the order, or on one piece. `true` marks an SB Mat (shadowbox mat) charge so To Order, In Stock, and Inventory can say the order needs extra mat to line the shadowbox walls. Omit `sbMat` and the stored flag stays as it is. Payloads without `sbMat` keep working. Full access can also set or clear the flag on the card.

Sending the same `invoiceNumber` on different work orders creates one card per work order (and per piece, when a work order has several pieces) and links them under Connected Orders. The response includes `linkedOrders`. Those links are loaded from the shared invoice number, so a later work order on that invoice shows up on the cards that were already there. Each card's `(N/M)` is rewritten to that work order's place among the invoice's work orders.

### Upsert an order

```bash
curl -s -X POST http://127.0.0.1:4471/api/intake/orders \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{
    "workOrderNumber": "12345",
    "invoiceNumber": "21099",
    "customerName": "Sample Intake",
    "phone": "303-555-0199",
    "phoneCell": "303-555-0101",
    "phoneHome": "303-555-0102",
    "phoneWork": "303-555-0103",
    "dueDate": "2026-12-05",
    "size": "16x20",
    "pieceIndex": 1,
    "pieceCount": 1,
    "artDescription": "Graphite study of a cottonwood",
    "artLocation": "Bin A-1",
    "artCondition": "Good",
    "materials": [
      {"kind": "frame", "itemCode": "LJ-8801", "vendor": "Larson", "stockStatus": "not_in_stock"},
      {"kind": "top_mat", "itemCode": "C-9893", "vendor": "Crescent", "stockStatus": "in_stock"},
      {"kind": "glazing", "itemCode": "Museum 16x20", "vendor": "Larson"}
    ]
  }'
```

`PUT` is the same operation. A second call with the same W.O. and piece updates the card.

### Upload the order PDF

```bash
curl -s -X POST http://127.0.0.1:4471/api/intake/orders/12345/attachments \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -F "file=@./21099.pdf;type=application/pdf" \
  -F "filename=21099.pdf" \
  -F "pieceIndex=1"
```

Sending the same filename again replaces that file. It does not change the customer, materials, list, or any other card field. `pieceIndex` is required only when the work order has more than one piece.

A new Lifesaver revision should update the existing card and replace the order PDF without deleting photos. The scheduled check is separate from this app. It should call, in order:

1. `POST /api/intake/orders` with the same `workOrderNumber`. That updates the existing card and does not move it unless `forceList` is true. It does not delete attachments.
2. `POST /api/intake/orders/{workOrder}/attachments` with the newest PDF and form field `replaceOrderPdf=1`. That stores the new PDF, deletes older PDF rows on that card, and leaves image rows and their files in place.

```bash
curl -s -X POST http://127.0.0.1:4471/api/intake/orders/12345/attachments \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -F "file=@./21099.pdf;type=application/pdf" \
  -F "filename=21099.pdf" \
  -F "replaceOrderPdf=1"
```

`replaceOrderPdf` accepts `1`, `true`, or `on`. Without it, a different PDF filename is added beside the old one. Photos are not removed in either case.

These two production cards already have their order PDFs. The same request attaches or replaces the PDF on an existing card (set `INTAKE_API_KEY` to the production key):

```bash
curl -s -X POST "https://board.mastenonline.com/api/intake/orders/26522/attachments" \
  -H "Authorization: Bearer $INTAKE_API_KEY" \
  -F "file=@./20242.pdf;type=application/pdf" \
  -F "filename=20242.pdf"

curl -s -X POST "https://board.mastenonline.com/api/intake/orders/26523/attachments" \
  -H "Authorization: Bearer $INTAKE_API_KEY" \
  -F "file=@./20243.pdf;type=application/pdf" \
  -F "filename=20243.pdf"
```

`26522` is Lifesaver Test, invoice 20242, card `3847a0ac-0023-40c1-b048-e55310695091`. `26523` is David Ferrer, invoice 20243, card `7a12d370-3289-4e12-9767-8ed14d83e06b`.

### Correct stock on one work order

`PATCH /api/intake/orders/:workOrder/materials` sets statuses on an existing card. Omit `itemCode` when that card has only one line of the kind. Codes match with or without hyphens and with or without a trailing D. A discontinued mat sent as To Order or Order Placed is stored as **Discontinued – not in stock, needs attention** instead. `On Order` and `on_order` still parse as Order Placed.

```bash
curl -s -X PATCH http://127.0.0.1:4471/api/intake/orders/26523/materials \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{"materials":[{"kind":"top_mat","stockStatus":"in_stock"}]}'
```

Read the card first if you need the item code or there is more than one mat:

```bash
curl -s http://127.0.0.1:4471/api/intake/orders/26523 \
  -H "Authorization: Bearer dev-masten-intake-key"
```

Work order **26523** (David Ferrer, invoice 20243, card `7a12d370-3289-4e12-9767-8ed14d83e06b`) can show a mat as Order Placed while that mat is on the MATS IN STOCK sheet. The board never reads that sheet itself. The Order Placed value is whatever was stored when the card was created or last edited (`ordered`). To correct 26523, PATCH the mat to `in_stock` as above, or include its code in the daily stock check below. Either one sets it to In Stock. If the GET shows more than one mat line, add `itemCode` from that response so only the mat that is on the sheet changes.

### Daily stock check

`POST /api/intake/stock-check` is the re-check to run when an order arrives and once a day after you read the sheets. Send the codes that are in stock. Omit a sheet to leave that material alone. An empty array means the sheet lists nothing.

- A mat or fillet whose code is in the sheet becomes **In Stock**, including a line that was Order Placed.
- A mat or fillet that is not in the sheet becomes **To Order**, except lines already **Order Placed** or **Here**.
- Frames are not changed. A frame stays In Stock when someone marked it that way.
- Glass and foam are not changed and never show up in To order.
- A discontinued mat that is not in the sheet becomes **Discontinued – not in stock, needs attention**, never To Order.
- Optional `discontinuedMats` adds those codes (or replaces the list when `replaceDiscontinued` is true) and then applies the same rules.

```bash
curl -s -X POST http://127.0.0.1:4471/api/intake/stock-check \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{
    "matsInStock": ["C9893", "WB-1234"],
    "filletsInStock": ["FL-88"],
    "discontinuedMats": ["C9893D"]
  }'
```

The response lists how many lines were checked and the changes (capped at 200).

### Inventory (mats and fillets on hand)

The Inventory page (`/inventory`) is the shop list of leftover mats and fillet stock. It does not change card stock statuses, the daily stock check, To order, or the In Stock pull list. Each leftover mat piece is its own row. A fillet row keeps width, piece count, stick lengths, total footage, and location T1–T12.

`GET /api/intake/inventory` returns the rows, including `notes`. Optional query: `kind=mat|fillet`, `status=in_stock|used`, `code=C1101`, `reservedFor=26596`. `reservedFor` keeps items whose notes contain a line starting `For W.O. 26596`.

`POST /api/intake/inventory/import` is the one-time load from the mats-in-stock sheet and the fillet sheet. Send one object per physical mat piece (split each size column into its own item) and one object per fillet row. `replace: true` deletes every stored item of the kinds in that payload, then inserts the new rows, so the same payload can be posted again.

```bash
curl -s http://127.0.0.1:4471/api/intake/inventory?kind=mat&status=in_stock \
  -H "Authorization: Bearer dev-masten-intake-key"

curl -s -X POST http://127.0.0.1:4471/api/intake/inventory/import \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{
    "replace": true,
    "items": [
      {
        "kind": "mat",
        "vendor": "Crescent",
        "code": "C1101",
        "size": "32 x 16 5/8",
        "source": "mats-in-stock",
        "raw": { "sheet": "crescent", "code": "C1101", "SIZE 1": "32 x 16 5/8" }
      },
      {
        "kind": "fillet",
        "vendor": "Larson",
        "code": "150CG",
        "description": "EUROPEAN GOLD",
        "width": "1/4",
        "availability": "AV",
        "pieces": 5,
        "stickLengths": "96 in (4 sticks), 60 in (1 stick)",
        "totalFootage": "80.3",
        "location": "T1",
        "source": "fillet-inventory",
        "raw": { "Fillet Number": "150CG", "LOCATION": "T1" }
      }
    ]
  }'
```

The import response reports `received`, `inserted`, `deleted`, `mats`, `fillets`, `kinds`, and `replace`.

`POST /api/intake/inventory/{id}/use` marks one piece used. Body: `{ "workOrder": "26596", "invoice": "20366", "note": "optional" }`. The actor is recorded as `automation`.

`POST /api/intake/inventory/{id}/note` appends one reservation line to `notes` and leaves status, `usedFor`, and every other inventory field unchanged. Body: `{ "workOrder": "26596", "invoice": "20366", "customer": "Sample Customer", "note": "optional" }`. The line is `For W.O. 26596, Inv 20366, Sample Customer (added 12/21 by automation)`. The actor is `automation`. If a line starting `For W.O. 26596` is already on that item, the response is 200 and the item is unchanged. Unknown id is 404. A used item is 409.

`DELETE /api/intake/inventory/{id}/note?workOrder=26596` removes only the reservation line for that work order.

### Mats already on an active work order

`GET /api/intake/materials/in-use?codes=C9631,B8471` is read-only. The order email uses it to say whether a mat on the new card is already on another job, so the shop can share one mat sheet. Send the codes from the order you just created. Repeat `codes` or separate them with commas. Up to 500 codes.

A code matches a mat line when, after trimming, the letters and digits are the same ignoring case, spaces, and hyphens. One trailing `D` is the discontinued variant of that mat, so `C9631`, `c-9631`, and `C9631D` are the same mat. The response still shows the code you asked for and the exact code stored on the card. Only top mat, 2nd mat, and 3rd mat lines count. Frames, fillets, glass, and foam do not.

A card is included only when it is an active work order:

- `archived` is 0. A card marked archived is out even if it is still sitting in Matting or another production column. That includes imported Trello cards that were closed, and imports filed under Ready to be Archived because their old column is gone.
- The list kind is `production`. Kind `done` is **Completed 🎊** and **Ready to be Archived**, so those columns are out even when an import left the archived flag unset.
- Kind `utility` is not a work order: Master Customer List, Sales Leads, and Templates. The kind map also treats the retired Text Messages and Estimates/Quotes columns as utility.

`finishedSize` is the card's dimensions. `materials[].size` is the mat sheet to buy for that finished size (32x40, 40x60, or check size), the same sizes To order shows. `materials[].status` is the stock status label.

```bash
curl -s "http://127.0.0.1:4471/api/intake/materials/in-use?codes=C9631,B8471" \
  -H "Authorization: Bearer dev-masten-intake-key"
```

```json
{
  "activeRule": {
    "includedListKind": "production",
    "excludesArchived": true,
    "doneLists": ["Completed 🎊", "Ready to be Archived"],
    "utilityLists": ["Text Messages", "Estimates/Quotes", "Master Customer List", "Sales Leads", "Templates"],
    "summary": "A work order is active when the card is not archived and its list kind is production. Done lists (Completed 🎊, Ready to be Archived) are out even when the card was never archived. A card with the archived flag set is out on every list. Utility lists (Text Messages, Estimates/Quotes, Master Customer List, Sales Leads, Templates) are not work orders."
  },
  "codes": [
    {
      "code": "C9631",
      "baseCode": "C9631",
      "inUse": true,
      "cards": [
        {
          "cardId": "card-helen",
          "workOrderNumber": "26530",
          "invoiceNumber": "20250",
          "customerName": "Helen Park",
          "list": "Matting",
          "listKind": "production",
          "finishedSize": "16x20",
          "pieceIndex": 1,
          "pieceCount": 1,
          "materials": [
            {
              "itemCode": "C9631D",
              "kind": "top_mat",
              "kindLabel": "Top mat",
              "status": "In Stock",
              "statusId": "in_stock",
              "size": "32x40"
            }
          ]
        }
      ]
    },
    {
      "code": "B8471",
      "baseCode": "B8471",
      "inUse": false,
      "cards": []
    }
  ]
}
```

That sample is the shape, not a live card. `C9631` is in use because a Matting card stores `C9631D`. `B8471` is not on any active work order. A missing or empty `codes` value returns 400.

### Discontinued mat codes

Admins edit the list at `/discontinued`. The same list is available to the intake API. A code matches with or without a trailing D, and hyphens are ignored. `mode` is `add` (default) or `replace`.

```bash
curl -s http://127.0.0.1:4471/api/intake/discontinued-mats \
  -H "Authorization: Bearer dev-masten-intake-key"

curl -s -X PUT http://127.0.0.1:4471/api/intake/discontinued-mats \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{"mode":"add","codes":["C9893D",{"code":"WB-440D","note":"Lifesaver discontinued"}]}'

curl -s -X DELETE http://127.0.0.1:4471/api/intake/discontinued-mats \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{"codes":["WB-440D"]}'
```

A material description that contains `DISCONTINUED` (Lifesaver’s `<NAME>-DISCONTINUED-CHECK STOCK`) adds that item code to the list.

Mat lines in To order show the sheet size to buy, not the artwork size. Anything that fits in 32×40, in either orientation, shows **32x40** (a 16×20 piece included). Anything larger that fits in 40×60 shows **40x60**. Anything bigger shows **check size**. Add the next sheet to `MAT_ORDER_SIZES` in `src/data/board-schema.ts` when the shop starts ordering it.

### Set stock, add a note, move the list

```bash
curl -s -X PATCH http://127.0.0.1:4471/api/intake/orders/12345/materials \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{"materials":[{"kind":"frame","itemCode":"LJ-8801","stockStatus":"ordered"}]}'

curl -s -X POST http://127.0.0.1:4471/api/intake/orders/12345/notes \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{"body":"Glass still needs a person to check the rack."}'

curl -s -X POST http://127.0.0.1:4471/api/intake/orders/12345/move \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{"list":"Special Orders"}'
```

### List work orders

`GET /api/intake/orders` lists cards. It does not replace `GET /api/intake/orders/12345`, which still reads one work order. `list` is a column name, matched without case sensitivity (`matting`, `Completed`, and `Completed 🎊` all resolve). `New Work Orders` resolves to Verified Orders. An unknown name returns 400 and the real list names. `active=true` (also `1` or `yes`) is the same active work order rule as the mat lookup: not archived, production lists only. `active=false` (also `0` or `no`) is everything else: archived cards, Completed 🎊, Ready to be Archived, and utility lists. Omit `active` to return every card.

```bash
curl -s "http://127.0.0.1:4471/api/intake/orders?list=Matting&active=true" \
  -H "Authorization: Bearer dev-masten-intake-key"
```

```json
{
  "list": "Matting",
  "active": true,
  "activeRule": {
    "includedListKind": "production",
    "excludesArchived": true,
    "doneLists": ["Completed 🎊", "Ready to be Archived"],
    "utilityLists": ["Text Messages", "Estimates/Quotes", "Master Customer List", "Sales Leads", "Templates"],
    "summary": "A work order is active when the card is not archived and its list kind is production. Done lists (Completed 🎊, Ready to be Archived) are out even when the card was never archived. A card with the archived flag set is out on every list. Utility lists (Text Messages, Estimates/Quotes, Master Customer List, Sales Leads, Templates) are not work orders."
  },
  "orders": [
    {
      "cardId": "card-helen",
      "workOrderNumber": "26530",
      "invoiceNumber": "20250",
      "customerName": "Helen Park",
      "list": "Matting",
      "listKind": "production",
      "archived": false,
      "finishedSize": "16x20",
      "pieceIndex": 1,
      "pieceCount": 1
    }
  ]
}
```

`list` and `active` are `null` when those filters are omitted. `orders` is the full match, in board order.

### Read it back

```bash
curl -s http://127.0.0.1:4471/api/intake/orders/12345 \
  -H "Authorization: Bearer dev-masten-intake-key"
```

### Import Trello history

`POST /api/intake/history` loads cards that were migrated off the old Trello board, including completed and archived ones. It uses the same bearer token as the other intake routes. It does not move cards, check stock, or send notifications. Sending the same Trello card id again updates that imported card and does not create a second one. If live intake already created a card for that work order, the import leaves the live card in place and only fills blank history (description, phone, email, labels, checklists, comments, and files that are not already attached).

List names are matched to the current columns, including `Jersey Re-Do's` → Re-do's and `Completed` → Completed 🎊. A list that no longer exists, including the six retired columns, is filed under Ready to be Archived and marked archived. No new columns are created.

Titles in the form `Customer W.O.##### Inv.###### (n/m) size phone` fill the customer, work order, invoice, piece, size, and phone. `Inv.#` and `(n of m)` are accepted too. Explicit fields override the title.

Set `dryRun` to `true`, or add `?dryRun=1`, to report what would be created, updated, merged, or skipped without writing. Send at most 100 cards per request and repeat the call for the next batch.

Small attachments still take a public `url`, a `contentBase64` payload, or a multipart upload, and those stay at 20 MB. PDFs are stored the same way as order PDFs. For a file upload, post `multipart/form-data` with a `payload` field holding the JSON and a file field named by `attachments[].fileField`. A file that is already in storage is registered with `storageKey` (or a Blob `url` for this store) and is not downloaded again. See [Upload a large PDF or photo](#upload-a-large-pdf-or-photo).

```bash
curl -s -X POST http://127.0.0.1:4471/api/intake/history?dryRun=1 \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{
    "dryRun": true,
    "cards": [
      {
        "trelloId": "5f2c1a9e8b7d6c001234abcd",
        "title": "Elena Vasquez W.O.18440 Inv.21088 (1/2) 16x20 303-555-0148",
        "list": "Completed",
        "closed": true,
        "createdAt": "2024-03-02T15:04:00.000Z",
        "lastActivityAt": "2024-06-11T18:22:00.000Z",
        "description": "Graphite study of a cottonwood. Museum glass.",
        "email": "elena@example.com",
        "labels": ["VIP", "Completed"],
        "checklists": [
          { "title": "Shop", "items": [{ "text": "Join frame", "checked": true }] }
        ],
        "comments": [
          { "id": "comment-1", "author": "Reed", "body": "Called the client.", "createdAt": "2024-03-04T12:00:00.000Z" }
        ],
        "attachments": [
          { "filename": "21088.pdf", "url": "https://example.com/21088.pdf", "mimeType": "application/pdf" }
        ]
      }
    ]
  }'
```

Drop `dryRun` (and the query string) to write the cards. A second identical call reports `updated` instead of `created`.

### Upload a large PDF or photo

Vercel functions reject request bodies over about 4.5 MB, so a photo or PDF cannot be posted to `/api/intake/history` or `/api/intake/orders/:workOrder/attachments` once it is that large. `POST /api/intake/uploads` returns a PUT target. The client sends the bytes straight to storage, then registers the storage key. PDFs and images only (`image/jpeg`, `image/png`, `image/webp`, `image/gif`, `image/svg+xml`). The direct path allows up to 500 MB. `contentBase64` is unchanged and still stops at 20 MB.

The same filename on a Trello card replaces that file. The same filename on a live card is left as it is. Neither inserts a second row. `POST /api/intake/uploads` reports `"action": "skip"` in that live-card case and there is nothing to PUT.

`POST /api/intake/uploads` uses the intake bearer token. The PUT uses the `upload.headers` from the response: a signed upload grant locally, a Vercel Blob presigned PUT when only Blob is configured, or an R2 presigned PUT when the R2 variables are set. The R2 header is `Content-Type`. Do not send `R2_SECRET_ACCESS_KEY` or `BLOB_READ_WRITE_TOKEN` to the client, and do not add the intake bearer token to the R2 PUT.

```bash
curl -s -X POST http://127.0.0.1:4471/api/intake/uploads \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{"filename":"shop-photo.jpg","size":7340032,"mimeType":"image/jpeg","trelloId":"5f2c1a9e8b7d6c001234abcd"}'
```

```json
{
  "action": "store",
  "storageKey": "intake/5f2c1a9e8b7d6c001234abcd/6f1c2a9e-3b7d-4c6e-9d11-2a6e5b0c4f18-shop-photo.jpg",
  "filename": "shop-photo.jpg",
  "mimeType": "image/jpeg",
  "size": 7340032,
  "token": "<upload grant>",
  "url": null,
  "upload": {
    "method": "PUT",
    "url": "http://127.0.0.1:4471/api/intake/uploads/put",
    "headers": { "authorization": "Bearer <upload grant>", "content-type": "image/jpeg" }
  }
}
```

With R2, `url` is the public object URL only when `R2_PUBLIC_URL` is set. Otherwise `url` is null and `/api/attachments` serves the file. With Blob and no R2, `url` is the public Blob URL and `upload.url` is the presigned PUT. Locally, with neither configured, `url` is null and the PUT writes `data/uploads`. `"action": "replace"` reuses the storage key already on that card. Register and complete call HeadObject when R2 is active, and store that same storage key.

```bash
curl -s -X PUT "$UPLOAD_URL" -H "Authorization: Bearer $UPLOAD_GRANT" -H "Content-Type: image/jpeg" --data-binary @shop-photo.jpg
```

Use the `upload.headers` from the JSON response. For R2 that is `Content-Type`. For Vercel Blob those headers are the Blob presign headers (`x-api-version`, `x-vercel-blob-store-id`, `x-content-type`, and the rest). Neither is the intake API key.

Register the file on a card that already exists:

```bash
curl -s -X POST http://127.0.0.1:4471/api/intake/uploads/register \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{"token":"<upload grant>"}'
```

```json
{ "cardId": "3847a0ac-0023-40c1-b048-e55310695091", "storageKey": "intake/5f2c1a9e8b7d6c001234abcd/6f1c2a9e-3b7d-4c6e-9d11-2a6e5b0c4f18-shop-photo.jpg", "filename": "shop-photo.jpg", "source": "upload", "action": "store" }
```

If the card does not exist yet, send `storageKey` on the history import instead of calling register. The same call creates the card and attaches the file. A Blob `url` for this store is accepted in place of `storageKey` and is not downloaded.

```bash
curl -s -X POST http://127.0.0.1:4471/api/intake/history \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{
    "cards": [{
      "trelloId": "5f2c1a9e8b7d6c001234abcd",
      "title": "Elena Vasquez W.O.18440 Inv.21088 (1/1) 16x20 303-555-0148",
      "list": "Completed",
      "attachments": [{
        "filename": "shop-photo.jpg",
        "mimeType": "image/jpeg",
        "storageKey": "intake/5f2c1a9e8b7d6c001234abcd/6f1c2a9e-3b7d-4c6e-9d11-2a6e5b0c4f18-shop-photo.jpg"
      }]
    }]
  }'
```

You can also register without the grant, with `trelloId` or `cardId` plus `storageKey`, `filename`, and `mimeType`. Sending the same filename again does not create a second attachment.

```python
import json, os, urllib.request

base = os.environ.get("BOARD_URL", "http://127.0.0.1:4471")
key = os.environ.get("INTAKE_API_KEY", "dev-masten-intake-key")
filename = "shop-photo.jpg"
data = open(filename, "rb").read()
trello_id = "5f2c1a9e8b7d6c001234abcd"

def call(path, payload=None, method="POST"):
    req = urllib.request.Request(
        base + path,
        data=None if payload is None else json.dumps(payload).encode(),
        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
        method=method,
    )
    with urllib.request.urlopen(req) as res:
        return json.load(res)

# The card has to exist before register. Import it first, or use storageKey on /api/intake/history.
target = call("/api/intake/uploads", {
    "filename": filename,
    "size": len(data),
    "mimeType": "image/jpeg",
    "trelloId": trello_id,
})
if target["action"] != "skip":
    put = urllib.request.Request(target["upload"]["url"], data=data, headers=target["upload"]["headers"], method="PUT")
    urllib.request.urlopen(put).read()
    registered = call("/api/intake/uploads/register", {"token": target["token"]})
    print(registered["action"], registered["filename"])
```

Signed-in people with full access use the same direct PUT from the card: Upload PDF and Add photo call `POST /api/uploads`, PUT the file, then `POST /api/uploads/complete`. Marketing cannot upload. `/api/uploads` stays on Clerk. `/api/intake/uploads` stays on the bearer token.

### Lifesaver status sync

Moving a card into **Completed 🎊** (drag, the list menu, or any intake move) queues one pending event for that work order. Moving it out of Completed queues `{ "direction": "reverted", "toList": "<column>" }` so an outside automation can put Lifesaver back to the status it had before. Direction treats **Verified Orders** and the older name **New Work Orders** as the same column, so that rename is not a move into or out of Completed. A card with no work order number never queues an event. `POST /api/intake/history` never queues one either, including when it creates or relocates a completed card. This feed does not email, text, or write a customer note.

Rapid moves collapse. If a pending event already exists for that work order, it is replaced with the latest column. If that latest state is the same as the last successful sync, the pending event is deleted. A completion that is undone before it is acknowledged is dropped, because Lifesaver was never changed. One work order has at most one pending event. The oldest pending event is first.

`lastSyncedLifesaverStatus` is the Lifesaver status already stored for that work order. On a `reverted` event it is the `lifesaverStatusBefore` saved when completion was acknowledged (the status to restore). On a `completed` event it is the `lifesaverStatusAfter` from the last acknowledgement, or null when Lifesaver has not been synced. Send both statuses on a successful completion ack so a later revert still knows the previous status.

A card shows one short line: `Lifesaver: pending`, `Lifesaver: failed: <error>`, or `Lifesaver: Completed ✓ (synced 12/10 3:05 PM)` after a successful completion sync. The time is America/Denver.

```bash
curl -s http://127.0.0.1:4471/api/intake/status-sync/pending \
  -H "Authorization: Bearer dev-masten-intake-key"
```

```json
{
  "events": [
    {
      "id": "8f0c2d1a-7b3e-4c9a-9d11-2a6e5b0c4f18",
      "cardId": "3847a0ac-0023-40c1-b048-e55310695091",
      "workOrderNumber": "26522",
      "invoiceNumber": "20242",
      "customerName": "Lifesaver Test",
      "direction": "completed",
      "fromList": "Matting",
      "toList": "Completed 🎊",
      "createdAt": "2026-12-10T22:05:00.000Z",
      "lastSyncedLifesaverStatus": null
    }
  ]
}
```

Acknowledge each event. `ok: true` marks it done and stores the Lifesaver statuses on every card for that work order. `ok: false` leaves it pending, adds one to `attempts`, and stores `error`. Acknowledging an event that is already done changes nothing. An unknown id is reported as `missing` and the rest of the batch still runs.

```bash
curl -s -X POST http://127.0.0.1:4471/api/intake/status-sync/ack \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{
    "results": [
      {
        "id": "8f0c2d1a-7b3e-4c9a-9d11-2a6e5b0c4f18",
        "ok": true,
        "lifesaverStatusBefore": "In Production",
        "lifesaverStatusAfter": "Completed"
      }
    ]
  }'
```

```json
{
  "results": [
    { "id": "8f0c2d1a-7b3e-4c9a-9d11-2a6e5b0c4f18", "status": "done", "attempts": 0, "error": null }
  ]
}
```

A failed attempt looks like this:

```bash
curl -s -X POST http://127.0.0.1:4471/api/intake/status-sync/ack \
  -H "Authorization: Bearer dev-masten-intake-key" \
  -H "Content-Type: application/json" \
  -d '{"results":[{"id":"8f0c2d1a-7b3e-4c9a-9d11-2a6e5b0c4f18","ok":false,"error":"Lifesaver timed out"}]}'
```

```json
{
  "results": [
    { "id": "8f0c2d1a-7b3e-4c9a-9d11-2a6e5b0c4f18", "status": "pending", "attempts": 1, "error": "Lifesaver timed out" }
  ]
}
```

Audit one work order, oldest first, including finished events:

```bash
curl -s "http://127.0.0.1:4471/api/intake/status-sync/history?wo=26522" \
  -H "Authorization: Bearer dev-masten-intake-key"
```

```json
{
  "workOrderNumber": "26522",
  "events": [
    {
      "id": "8f0c2d1a-7b3e-4c9a-9d11-2a6e5b0c4f18",
      "cardId": "3847a0ac-0023-40c1-b048-e55310695091",
      "workOrderNumber": "26522",
      "invoiceNumber": "20242",
      "customerName": "Lifesaver Test",
      "direction": "completed",
      "fromList": "Matting",
      "toList": "Completed 🎊",
      "createdAt": "2026-12-10T22:05:00.000Z",
      "lastSyncedLifesaverStatus": "Completed",
      "status": "done",
      "attempts": 0,
      "error": null,
      "processedAt": "2026-12-10T22:06:00.000Z",
      "lifesaverStatusBefore": "In Production",
      "lifesaverStatusAfter": "Completed"
    }
  ]
}
```

`X-API-Key` works in place of the bearer token, same as the other intake routes.

Delete every piece of a work order, including its files:

```bash
curl -s -X DELETE http://127.0.0.1:4471/api/intake/orders/12345 \
  -H "Authorization: Bearer dev-masten-intake-key"
```

Run the same flow against a live server:

```bash
npm run test:intake
```

The test uses a throwaway work order number and deletes that order before it exits. It does not leave a card on the board.

## Data model

SQLite. Development uses a local file. Production uses Cloudflare D1. A Turso libSQL database is an optional fallback when the D1 variables are unset.

- `users` — the allowlist, matched by verified email. `role` is `admin` (full access) or `marketing` (view-only). `password_hash` is kept and unused. `clerk_user_id` is filled in the first time that person signs in.
- `lists` — the shop columns, in `position` order. The first column is Verified Orders. `kind` is `production`, `done`, or `utility`. `done` is Completed 🎊 and Ready to be Archived. A card is an active work order when `archived` is 0 and its list kind is `production`. Utility columns (Master Customer List, Sales Leads, Templates) are not work orders. Archiving a card takes it out of active work even when the card stays in a production column. To order only looks at open production cards, and it skips glass, foam, and discontinued mats.
- `labels` — name and color.
- `custom_fields` and `custom_field_options` — the 15 dropdowns.
- `cards` — one row per piece. Unique on (`work_order_number`, `piece_index`) when a work order is set. `piece_index` and `piece_count` are the work order's place on its invoice (N of M distinct work orders) when that work order has one card. Holds customer, `phone` (the title number), `phone_cell`, `phone_home`, `phone_work`, email, invoice, dimensions (`size`), due date, start date, working notes, and the description sections. Connected Orders on the card are the other work orders that share the invoice number. `lifesaver_status_before`, `lifesaver_status_after`, `lifesaver_synced_at`, and `lifesaver_synced_direction` remember the last successful Lifesaver sync for that work order.
- `lifesaver_status_events` — pending and finished Lifesaver sync events. At most one `pending` row per work order. The intake status-sync routes read and acknowledge these rows. They do not notify the customer.
- `card_labels`, `card_assignees`, `card_field_values` — labels, people, and dropdown values.
- `material_lines` — kind, item code, vendor, and stock status.
- `in_stock_pulls` — whether an In Stock mat or fillet on a card has been pulled. Keyed by card, kind, and item code so a later intake rewrite of material rows does not clear the mark. Does not change `stock_status`. Migration name: `in_stock_pulls`.
- `inventory_items` — leftover mat pieces and fillet stock. `kind` is `mat` or `fillet`. Mats store one row per physical leftover with width, height, and size label. Fillets store width, pieces, stick lengths, total footage, and location. `availability` is `available` or `discontinued`. `status` is `in_stock` or `used`. `source` and `raw` keep the original spreadsheet row from the import. Migration name: `inventory_items`. Database setup version `3`.
- `discontinued_mats` — mat codes that can only come from stock on hand. Editable by admins and by the intake API.
- `notes` — author and timestamp.
- `checklists` and `checklist_items`.
- `attachments` — filename, mime type, and storage key. The Lifesaver PDF is `<invoice>.pdf`.
- `activity` — who changed what, and when. The bot’s name is `Masten Orders bot`.
- `completed_piece_events` — one row per card per America/Denver month, using the first time that card entered Completed in that month. Database setup version `8`.
- `completed_month_totals` — stored monthly piece counts so the history log survives later card edits. The visible log starts with January 2027.

## Everyday use

The board scrolls sideways across the lists. On a phone, a touch drag starts only after a short press-and-hold, so scrolling a column does not move a card. **Lock dragging** / **Unlock dragging** in the filter bar turns dragging off for this person on this device and remembers that choice.

A circle by the customer name moves that card to Completed. Clicking a card opens it over the board. Closing it leaves the board where it was. `/cards/<id>` still opens the card on its own page.

A slim **Completed** bar sits under the filter bar. Each unique card moved into Completed counts as one piece toward a goal of 130. Full access can click the goal number to change it. The count resets at the start of each calendar month in America/Denver. Cards that went through Re-do's do not count. Full access can mark a completed card **Doesn't count (quality)**. Moving a card out of Completed and back in the same month does not add a second piece. Counting starts when this version first sets up the database; cards already in Completed are not backfilled. When the goal is hit, the bar says **Goal reached! Team reward earned**. Small month arrows show a stored earlier month, and **Now** returns to the current month. The history log starts January 2027 and lives in the bar's settings popover.

When this browser moves a card into Completed, a small dance animation can play in the corner for about 3 seconds. It ignores clicks and has no sound. The gear on the counter bar opens **Dance GIF on this browser**, which turns it off in localStorage. Full access can also change the board default there.

Each tile shows the cover photo, the date the card was added, a Lifesaver sync line when one is pending, failed, or completed, and the status of Frame, Top mat, 2nd mat, Glass, and Fillets when that line exists. Notes on the card save while you type. Full access can view, edit, and move every card, and can open Users and Discontinued mats. Marketing can browse every list and card, open details, and view or download pictures and attachments. Marketing cannot drag, edit, change a status, mark ordered, upload, delete, comment, or manage users.

**Clients** lists one row per customer. The same name, ignoring case and punctuation, is one client. Each row shows phone and email, then every order newest first: work order, invoice, description, dates, and status, including completed cards and cards imported from Trello. Search matches the name or the phone. A new intake card or a historical import shows up on the next refresh.

**Ordering** is one page with To Order, Ordered History, and In Stock tabs (`/to-order?tab=history` and `/to-order?tab=stock`). **To order** groups every To Order line by vendor. A vendor filter uses the same canonical vendor names as the section headings. Print makes one vendor per sheet and leaves out the nav and buttons. Once a line is marked ordered, it leaves To Order and appears in **Ordered History**, grouped by vendor and the Denver date it was marked ordered. History can be searched, filtered by date, and printed. Mark ordered asks for confirmation first. In Ordered History, full access can set a line’s stock status, including several lines at once. That updates the work order material. After a material status change, a card in an in-progress column can move forward to Chop and Join, Matting, or Close when the frame and the mats, glass, and foam are ready. Each material row stays its own line, even when two pieces of one work order use the same code. Full access can use **Add material** to put a line on that same list, such as a mis-cut reorder. The form asks for kind (frame, mat, fillet, or other), code, optional vendor, size or length, qty, customer name, work order, and a note. A matching work order fills the customer name, and that name stays editable. Vendor sections merge aliases such as AMPF and AMPF Molding. Stored vendor text is not rewritten. Manual lines show a Manual tag. A mat code still gets the shared-mat note. Mark ordered and Undo order work the same way, and Remove deletes the manual line. Marketing can view the list and cannot add or change it. Mat lines show a Notes area. If another active board order uses the same mat code, the note says the mat might be shared with that work order and customer. Size is not compared. Frames and fillets are not flagged. If the order has an SB Mat charge, the mat line also says the order needs extra mat to line the shadowbox walls. The In Stock pull list and Inventory show the same notes. Mats show the sheet size to order (32x40, 40x60, or check size). Mark ordered sets that line to Order Placed and records who clicked and when. Undo order restores the status it had before that click. Below that list, **In Stock** shows every mat and fillet on an active order whose status is In Stock. Each line starts Unpulled. Full access can mark it Pulled after the piece is taken from stored mats and put in the active orders area, and can tap again to revert. The mark is stored separately from stock status, so intake and the daily stock check still own In Stock. Unpulled lines stay first, with a count. Print hides the rest of the app and prints the full In Stock list, including pull status. Marketing can look and print, and cannot change a pull mark. When a pull-list code matches Inventory, the line also shows the leftover size or fillet location. When every material on a card in **Verified Orders** is Order Placed, Backorder, In Stock, Here (or another in-shop status), or is glass or foam, the card moves to **Order(s) Placed** and a note says why. To Order, Pending, and Discontinued – not in stock, needs attention keep it from moving. If that auto-move is undone by one of those statuses, the card returns to Verified Orders. Cards already past Order(s) Placed are left where they are. The same check runs after an intake material update or a stock check.

**Inventory** (`/inventory`, also linked from To order) lists leftover mats and fillets. Tabs switch Mats and Fillets. Search matches code, vendor, size, location, and notes. Used pieces stay hidden until **Show used** is on; those rows are struck through and keep the W.O. / invoice note. Print hides the rest of the app and prints the current tab. Full access can add a piece, edit it, mark it used, restore it, and delete it after confirm. Marketing can look and print. Discontinued codes stay usable from stock and are labeled stock only.

**Reserved Mats** sits above the inventory list. It shows unused pieces whose notes contain a `For W.O.` line, grouped by work order, newest first. Each group shows invoice, customer, and the board list when a card exists. A piece noted for more than one W.O. is flagged as a possible conflict. A reservation whose card is archived, completed, or missing is flagged **Order no longer active**. Print in that view prints the reserved pull sheet. Mark used still marks the piece used, and it then drops out of Reserved Mats.

## Accounts

Sign-in is Clerk. Access is the union of two server lists and the `users` table. `BOARD_FULL_ACCESS_EMAILS` is full access. `BOARD_VIEW_ONLY_EMAILS` is Marketing, and an empty or missing value means nobody has that role from the environment. Any verified email on the Clerk user is compared, ignoring case. A signed-in person on neither list sees **Not authorized** and is told to ask Jenny. They do not see the board.

Full access can do everything an admin could do before, including Clients, Users, and Discontinued mats. Marketing can browse every list, card, and the Clients directory, and can view or download pictures and attachments. Marketing cannot drag, edit, change a status, mark ordered, upload, delete, comment, or manage users. A person with full access opens **Users** (`/users`) to add an email, set the name that shows up on activity, change a role, or remove someone who is not already on the server lists. The last full-access person in the table cannot be removed.

The same environment variable names work on Vercel and on Cloudflare. `@clerk/nextjs` is used with `ClerkProvider`, `clerkMiddleware` in `src/proxy.ts`, and `await auth()`. Clerk reads `CLERK_SECRET_KEY` from the environment. Passing that secret into `clerkMiddleware` requires `CLERK_ENCRYPTION_KEY` and fails without it, so this app does not pass it. Next.js 16 names that file `proxy.ts`. OpenNext on Cloudflare still looks for `middleware.ts` in some releases; when the app moves, confirm the adapter runs `proxy.ts`, or re-export the same handler from `middleware.ts` if it does not. `currentUser()` calls Clerk's Backend API, so the Worker needs outbound HTTPS to Clerk. Do not put real email addresses in the repository.

`/api/intake` still uses `INTAKE_API_KEY` (`Authorization: Bearer` or `X-API-Key`) and does not use Clerk. That includes history import, mat-in-use, the order list, and Lifesaver status sync (`/api/intake/status-sync/pending`, `/ack`, and `/history`). Password login and the password page are retired. The old rows and password hashes are still in the database.
