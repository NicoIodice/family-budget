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
| `npm run demo` | Run it with invented data, on port 3100 |
| `npm run import` | Import years that are not imported yet. Add `-- --force` to replace them, or `-- <file>` for one workbook |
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
| `readings/<meter>.json` | The meter readings of water and Endesa, for all years |

`server/store.js` holds what the application can do with the data. `server/storage/json-files.js` is the adapter that keeps it in files; a database needs another adapter with the same four functions.

See [CONTRIBUTING.md](CONTRIBUTING.md) before changing anything.
