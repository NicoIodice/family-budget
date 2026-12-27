# Family Budget

Web application for the family budget. It runs on your own computer and saves its data as JSON files in a folder you choose, such as a Dropbox folder.

## Start

Requires Node.js 22 or later.

1. `npm install`
2. Copy `.env.example` to `.env` and set `DATA_DIR`.
3. Optional: put the workbooks in `excel/`, named `<anything>_<year>.xlsx`, and run `npm run import`.
4. `npm start`, then open http://localhost:3000. On Windows you can double-click `start-server.bat` instead, which also opens the browser.

## Commands

| Command | Purpose |
| --- | --- |
| `npm start` | Run the application |
| `npm run dev` | Run it and restart when server code changes |
| `npm run demo` | Run it with invented data, on port 3100. Add `-- 2031-01-01` to see it on another date |
| `npm run import` | Import years that are not imported yet. Add `-- --force` to replace them, or `-- <file>` for one workbook |
| `npm run receipts -- <file>` | Add food purchases with their receipt lines from a JSON file |
| `npm run verify` | Run all checks and tests |

## Structure

| Folder | Content |
| --- | --- |
| `public/` | The interface |
| `server/` | The local server and the file storage |
| `scripts/` | Excel import, demo and checks |
| `test/` | Tests, with invented data |

Data folder, with each kind of data in its own file:

| File | Content |
| --- | --- |
| `config.json` | Members, line ownership, preferences |
| `years/<year>.json` | The overview of one year |
| `expenses/<year>/<table>.json` | One expense table (food, endesa, water, vodafone, condominium) of one year |
| `tariffs/<supply>.json` | The prices of water, electricity and gas, with the date each started |
| `car/<list>.json` | The cars, and their refuels and maintenance, for all years |
| `readings/<meter>.json` | The meter readings of water and Endesa, for all years |

`server/store.js` holds what the application can do with the data. `server/storage/json-files.js` is the adapter that keeps it in files; a database needs another adapter with the same four functions.

## Adding receipts

`npm run receipts` reads a JSON file with a list of receipts. It is how an AI assistant adds the receipts it reads from email. Keep the file in `data/`, which is not in git.

```json
[{
  "source": "gmail:<message id>", "date": "2030-01-05", "description": "Shop", "amount": 3.5,
  "items": [{ "name": "Rice", "quantity": 2, "unit": "un", "price": 2, "amount": 4 }, { "name": "Discount", "amount": -0.5 }]
}]
```

- `source` identifies the receipt, so the same one is never added twice.
- `unit` is `un`, `kg` or `l`. `quantity`, `unit` and `price` are optional, and discounts are negative lines.
- Add `year` and `month` (1 to 12) when the purchase counts for another month than its date.
- A purchase typed before, with the same amount and day and no lines, gets the lines instead of being repeated.

See [CONTRIBUTING.md](CONTRIBUTING.md) before changing anything.
