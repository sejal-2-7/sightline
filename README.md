# Sightline

Turn a table into charts, in a local web app.

As a table grows, reading its rows stops telling you what the data is saying. Sightline shows the
table first and puts charts beside it, so you can see the shape of the data and still check the
rows it came from.

![A table of bike hires beside a stacked bar chart and a scatter chart](docs/sightline.png)

## Run it

You need Node 22.12 or newer.

```
npm install
npm start
```

Then open http://localhost:4360. Two made-up tables are included to try. For development,
`npm run dev` reloads the page as you edit.

## What it does

- **Tables.** Import a CSV file, drop one on the page, or paste cells from a spreadsheet. Sort, filter,
  and edit cells. Each column is read as numbers, dates or text, and you can change that.
- **Charts.** Bar, line, scatter, pie and histogram. Choose what to measure (count, total, average,
  median, lowest, highest), split by a second column, and group dates by day up to year.
- **Reading values.** Point at a chart or use the arrow keys. "Numbers" shows the same figures as a table.
- **Saving.** Work is saved on your own computer, in `data/`.

Some choices it makes on purpose:

- A column counts as numbers only if every filled cell is one, in one currency. Codes such as `02139` stay text.
- If you type something unreadable into a number column, the cell is marked and charts leave it out.
- A month with no rows is zero in a total, and a gap in an average.
- Averages cannot be stacked or put in a pie, because they do not add up to anything.
- "Other" is measured from its own rows. It is never an average of averages.
- Filtering never changes which colour belongs to which category.
- When rows are left out of a chart, a note under it says how many and why.

## What it does not do yet

- Charts and table share filters, but they are **not linked**: clicking a bar does not show its rows.
- Everything runs on the page's main thread, from scratch, on every change. See the numbers below.
- A scatter chart draws at most 4,000 dots, spread evenly through the table, and says so.
- There is no undo.
- A saved file can hold up to 64 MB. Times are read as UTC.

[ROADMAP.md](ROADMAP.md) says what comes next.

## How fast it is

`npm run bench`, in milliseconds, on a two-core 2.3 GHz machine:

| Rows | 10,000 | 100,000 | 1,000,000 |
|---|---|---|---|
| Read the CSV | 12 | 98 | 1,186 |
| Work out column types | 32 | 468 | 4,708 |
| Apply two filters | 1 | 5 | 41 |
| Filter, then redraw five charts | 14 | 25 | 253 |
| Edit one cell | 2 | 15 | 246 |

In Chrome on the same machine, a file of a million rows (59 MB) opens, but the page freezes for about
five seconds, and the result is too big to save.

## How it is built

TypeScript, React and Vite. The charts are drawn by code in this repository, with no chart library.

| Folder | What is there |
|---|---|
| `src/data/` | CSV, reading numbers and dates, the column store, filters and sorting |
| `src/charts/` | Chart settings, grouping, axes, and `scene.ts`, which turns them into a drawing |
| `src/ui/` | React components |
| `src/state.ts`, `src/workspace.ts` | Every action, and the saved file format |
| `server/` | The local server. It only accepts connections from this computer |

Tables are never changed in place: an edit makes a new table that shares the untouched columns. A chart
is worked out as plain data (a "scene") before anything is drawn, so tests can check it without a browser.

## Checking it

```
npm test               # unit tests, including a comparison with SQLite on random tables
npm run typecheck
npm run test:browser   # clicks through the real page; needs Playwright, see the top of the script
npm run bench
npm run samples        # makes the sample tables again
```

## Licence

MIT. The sample data is made up by `scripts/made-up.ts`.
