# Roadmap

Each session is one finished piece of work: built, tested and reviewed before the next one starts.
Sessions 1 and 2 are the heart of the project. The hours are estimates.

## 1. One table, many views (3–4 hours)

Charts and table stop being separate pictures of the data. Every bar, line point, slice, dot and bin
knows exactly which rows it stands for.

- Click or drag across marks to select their rows. Add to a selection, take away from it, clear it.
- The table marks the selected rows and can show only those. Selecting in the table marks the charts.
- Every other chart shows the selected part inside the whole: part of a bar, some of the dots.
- "Other", date groups, skipped blanks and undrawn dots all have to lead to the right rows.

**See it:** click "Lakeside" in a bar chart. Its rows light up in the table and in every other chart.

**Done when:** for thousands of random tables, charts and selections, the selected rows are exactly the
ones an equivalent SQLite query returns.

## 2. A million rows (4 hours)

Today a million rows freezes the page for five seconds on opening and takes 253 ms to filter and redraw
five charts, before any of the linking from session 1.

- Read files in a background thread, in pieces, with progress and a cancel button.
- Stop keeping every cell as separate text.
- Work out only what changed when a filter or a selection moves.
- Draw dense scatter charts as shaded squares that count every row, instead of 4,000 dots.
- Save tables this large without one huge file being rewritten each time.

**See it:** open a million-row file and keep scrolling while it loads. Then select across six linked charts.

**Done when:** a changed selection updates six linked charts and the table in under 100 ms, nothing
blocks the page for more than 50 ms, and every answer matches the simple version from session 1.

## 3. Edit from the chart (3–4 hours)

- Select a point or a bar, then type a new value, nudge it with the arrow keys, or drag it.
- Changing a total has to say how it is shared among its rows: evenly, in proportion, or not at all.
- Undo and redo for every change, in the table or on a chart.

**See it:** nudge a point. The cell, the totals and the other charts follow. Undo puts them all back.

**Done when:** after thousands of random edits, undos and redos, everything on screen equals a full
recalculation from the raw cells.

## 4. Charts that suit the data (3 hours)

- Suggest charts from the columns, using written rules, with a reason for each.
- Warn when a chart could mislead: too few rows, one value hiding the rest, a partly covered last month.

**See it:** open a table and choose from suggested charts, each with a sentence saying why.

**Done when:** a set of sample tables gets the charts and warnings written down for them beforehand.

## Later

- Small multiples: one small chart per category, on shared axes
- Dashboards: arrange charts on a page, with text between them
- Export charts as SVG and PNG
- Calculated columns, and joining two tables on a shared column
- Trend lines, reference lines and notes on a chart
- Comparing two versions of the same table
- Reading `.xlsx` files
