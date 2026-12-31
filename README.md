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
| `household/<list>.json` | Who the family is and what it has: `members` (with their first and last names, the nickname, their civil status and what each one is to the others), `properties`, `contracts`, `amounts` (rents, home loans and condominiums, with the date each started), `loans` (what is owed of the home loans), `vehicles`, `salaries` (what the company of each member pays, in gross amounts, with the discounts, the bonuses, the prize and the meal allowance), `absences` (their vacations in each year), `incomes` (what else each member receives, with the month each amount started) and `charges` (who pays each bill, and the refuels and the maintenance of each vehicle, with percentages and the date each started) |
| `images/<list>/<id>_<version>.json` | The picture of a member, a property or a vehicle, made smaller |
| `settings/budget.json` | How the budget is managed: line ownership, closed years, years in the archive, the plan of the next year with what was confirmed in it, answers to the notices, notifications marked as read |
| `settings/application.json` | Language, look and order of the cards |
| `catalog/<list>.json` | The companies and vehicle models offered in the forms, with those typed by hand |
| `years/<year>/overview.json` | The overview of the year |
| `years/<year>/food.json` | The purchases |
| `years/<year>/bills-<kind>.json` | One kind of bill (water, telecom, rent, ...), of every property or, for phones, of every member |
| `years/<year>/readings-<kind>.json` | The meter readings whose bill counts for the year |
| `years/<year>/vehicle-refuels.json`, `vehicle-maintenance.json` | The costs of the vehicles that count for the year |
| `years/<year>/closing.json` | What was calculated when the year was closed, which no longer changes |
| `tariffs/<supply>.json` | The prices of water, electricity and gas of each property, with their company and the date each started |
| `backup/<date>/` | A copy of everything, made before a folder of an earlier version is converted |

`server/store.js` holds what the application can do with the data. `server/storage/json-files.js` is the adapter that keeps it in files; a database needs another adapter with the same five functions. `server/history.js` remembers the last changes so that they can be undone, until the application stops. `server/migrate.js` converts folders of earlier versions when the application starts.

In the code a property is a "house" and a vehicle is a "car".

The districts, municipalities and parishes in `server/catalog/places.json` come from the [Carta Administrativa Oficial de Portugal 2025](https://www.dgterritorio.gov.pt/cartografia/cartografia-tematica/caop) of the Direção-Geral do Território, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), without the maps. Their codes, and the districts of the islands, are those of the [table of the tax office](https://www.portaldasfinancas.gov.pt/pt/download/TabelaFreguesias.pdf) of 2015, and of the [table of the parishes restored in 2025](https://economiafinancas.com/codigos-das-freguesias-e-dos-servicos-de-financas/), which has the codes of INE. For a newer version, download the three tables, turn the PDF into text with `pdftotext -enc UTF-8 -layout`, run `node scripts/places.js <Areas_Freguesia_CAOP<year>.csv> <TabelaFreguesias.txt> <restored>.xlsx`, and check the names that it shows.

The lists of companies and vehicle models are in `server/catalog/`. After changing one, increase its `version`: the data folder is then updated, and keeps what was typed by hand.

## Adding receipts

`npm run receipts` reads a JSON file with a list of receipts. It is how an AI assistant adds the receipts it reads from email. Keep the file in `data/`, which is not in git.

```json
[{
  "source": "gmail:<message id>", "date": "2030-01-05", "description": "Shop", "amount": 3.5,
  "items": [{ "name": "Rice", "quantity": 2, "unit": "un", "price": 2, "vat": 6, "amount": 4 }, { "name": "Discount", "amount": -0.5 }]
}]
```

- `source` identifies the receipt, so the same one is never added twice.
- `unit` is `un`, `kg` or `l`. `quantity`, `unit`, `price` and `vat` (the rate in percentage, already in the price) are optional, and discounts are negative lines.
- Add `year` and `month` (1 to 12) when the purchase counts for another month than its date.
- Add `payerId` (the id of a member) when it was not paid by who is in charge of the food.
- A purchase typed before, with the same amount and day and no lines, gets the lines instead of being repeated.

## Tables of the income tax

`public/js/irs.js` has the official tables of what is withheld from salaries in mainland Portugal: [Despacho n.º 233-A/2026](https://info.portaldasfinancas.gov.pt/pt/atualidades/legislativa/Paginas/despacho-233-a-2026.aspx), and [Despacho n.º 12523-A/2026](https://info.portaldasfinancas.gov.pt/pt/informacao_fiscal/legislacao/diplomas_legislativos/Documents/despacho-12523-a-2026.pdf) for November. A year without tables uses the last ones known. When new ones are published, add them to `TABLES` with their year.

See [CONTRIBUTING.md](CONTRIBUTING.md) before changing anything.
