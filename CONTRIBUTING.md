# Guidelines

These rules apply to every change, whether made by a person or by an AI assistant.

## Workflow

1. Create a branch from an up-to-date `main`: `git switch main`, `git pull`, `git switch -c feature/<name>` (or `fix/<name>`).
2. Make one feature or fix per branch.
3. Add or update tests in the same branch.
4. Run `npm run verify`. It must pass before the work is considered done.
5. Push the branch and open a pull request. Merge only when CI is green.

Never commit or push to `main`. The hooks in `.githooks` (activated by `npm install`) block both, and run the checks.

## Personal data

The repository is not a place for personal data.

- Real figures, names and workbooks stay out of code, tests, documentation, commits and pull requests.
- Data lives in `DATA_DIR`, workbooks in `excel/`, and local settings in `.env`. None of them are in git.
- Tests use `test/helpers/dummy.js` and temporary folders, never `DATA_DIR`.
- `npm run check` compares the code and the commits of the branch with the data on this computer. Names, plates and descriptions of the family stop the commit or the push. Other texts and figures are only a warning, because they can be a coincidence: replace those that are real. It cannot do this in CI, where there is no data.

## Tests

| What changed | Where to test it |
| --- | --- |
| Calculations | `test/budget.test.js`, `test/tariffs.test.js`, `test/car.test.js` |
| Members, properties, contracts, amounts, vehicles, conversion of old data | `test/household.test.js` |
| What each member receives | `test/incomes.test.js` |
| Salaries, income tax, holidays, vacations | `test/work.test.js` |
| Contracts, who pays, how much each one paid | `test/charges.test.js` |
| API, validation | `test/api.test.js` |
| Storage adapters | `test/storage.test.js` |
| Excel import | `test/import.test.js` |
| Pages and interaction | `test/ui.test.js` |
| Search for personal data in the code | `test/personal.test.js` |
| Texts | `test/i18n.test.js` (checks that both languages match) |

A bug fix starts with a test that fails. Layout and colours are not covered by tests: look at them with `npm run demo`, in light and dark mode.

## Code

- Plain HTML, CSS and JavaScript modules, with no build step. The application has no runtime dependencies; discuss before adding one.
- `public/js/budget.js`, `public/js/tariffs.js` (estimated bills), `public/js/car.js`, `public/js/household.js` (which bills a house has), `public/js/incomes.js` (what each member receives), `public/js/work.js` (what they live on, salaries and holidays), `public/js/irs.js` (what is withheld from a salary) and `public/js/charges.js` (who pays them) hold all calculations, without DOM or server code.
- What the family is and has goes in the profile and in `household/`. How the budget and the application work goes in the settings page and in `settings/`.
- Only `server/storage/` knows where data is kept. Everything else goes through `server/store.js`.
- Create elements with `h()` from `public/js/dom.js`. Never use `innerHTML`.
- Every visible text goes in `public/js/i18n.js`, in PT-PT and EN.
- What belongs to a year goes in the folder of that year, in a small file of its own (`server/store.js` lists them). A list that does not depend on the year stays outside.
- A closed year is only read: the store refuses changes to it, and pages use `context.closing` instead of calculating.
- The year in use only changes when the plan of the next one is closed, which closes the year before too. `yearTurn()` in `public/js/budget.js` says the stage, `defaultYear()` the year and `shownMonth()` the month to highlight: never use the date for them.
- The year is chosen in the header. A page that depends on it goes in `YEAR_PAGES` in `public/js/main.js`.
- Bills belong to a house and a kind of service, never to a company, so that years can be compared after a change of company.
- Hints use `data-tip` instead of `title`, long lists use `comboInput()` and dates use `dateInput()` from `public/js/popups.js`, so that every popup has the style of the application.
- Every page works on a phone, from 320 pixels wide. Lists of entries use `asList()` from `public/js/views/forms.js`.
- Every popup is built with `openFrame()` from `public/js/views/popup.js`: a header, content that scrolls and buttons that stay at the bottom. The fields of a form go in cards, with `section()` and its drawing. What cannot be taken back at once is asked with `askConfirm()`.
- A charge has the colour of the property or vehicle it is about, and `data-place` marks them together (`public/js/views/tiles.js`).
- A person is a circle with the picture or the initials, and the name as a hint: `peopleOf()` and `payerFields()` from `public/js/views/people.js`. Dividing is a button with a text, which opens a small popup.
- What is added or edited opens in a popup, with `itemForm()` from `public/js/views/forms.js`. The message after saving says what was created and what it was related to (`public/js/views/messages.js`).
- A section that closes uses `fold()` from `public/js/views/forms.js`, with its drawing, title and what matters most at the end.
- A notice about something that is missing goes at the top of its card or popup, below the title, never at the end. It has few words and a round yellow mark: `todo()` or, for a button, `data-missing`. Put it in the part where it is missing: `markMissing()` from `public/js/views/missing.js` marks the title of every part around it, up to the card, and says what to complete. Only the notices at the top of the page have a yellow background. They are shown one at a time, by order of importance, with `slides()` from `public/js/views/slides.js`, never move by themselves, and stay low: a title, a short text and the dots beside them.
- What the application warns about over time, such as the maintenance of the vehicles, goes to the bell of the header (`public/js/views/notifications.js`), and is calculated without saving it: only what was marked as read or not read is saved.
- Texts are short. What explains a card or a field, and is not needed every time, is the hint of an `info()` mark next to its name.
- A year in the archive is only marked in `settings/budget.json`. It leaves the lists to compare and the searches, which have a box to include it. Calculations that need the past keep reading it.
- A mistake is explained at the top of the popup and its field gets a red border, with `public/js/problems.js`. A new error key that does not have the name of its field goes in `FIELDS`.
- A property is never removed. A member or a vehicle that left the family goes to the history, with the reason and the date.
- Cards need an `id`: `public/js/cards.js` uses it to keep the order chosen by the user.
- Colours come from the variables at the top of `public/css/app.css`.
- Empty (`null`) and zero are different: an empty month is left out of averages.
- When the format of saved files changes, increase `schemaVersion` and convert existing files.

## Adding a page

1. Create the view in `public/js/views/`.
2. Register it in `PAGES` in `public/js/main.js`. If it is in the menu, give it a drawing in `TAB_ICONS` and a short name in `shortTabs`: on a phone the menu is a bar at the bottom.
3. Add its texts and tests, and look at it with a narrow window.
