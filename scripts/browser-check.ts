/**
 * Clicks through the real page in Chrome and compares what it shows with sums done here.
 *
 * Playwright is not a dependency. Install it with `npm install --no-save playwright`, or point
 * PLAYWRIGHT at a copy. CHROME can name the browser to use. SHOTS saves pictures to a folder.
 */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createApp } from '../server/app.ts';
import { parseCsv, writeCsv } from '../src/data/csv.ts';
import { BIKE_HEADER, bikeHires } from './made-up.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const from = process.env.PLAYWRIGHT;
const name: string = from ? pathToFileURL(join(from, 'index.mjs')).href : 'playwright';
const { chromium } = await import(name).catch(() => {
  console.error('Playwright was not found. Run: npm install --no-save playwright');
  process.exit(1);
});

const folder = await mkdtemp(join(tmpdir(), 'sightline-'));
const server = createServer(createApp({ data: join(folder, 'data'), samples: here('../samples'), dist: here('../dist') }));
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const home = `http://localhost:${(server.address() as AddressInfo).port}/`;
const browser = await chromium.launch({ executablePath: process.env.CHROME });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
const errors: string[] = [];
let expected = '';

async function newPage() {
  const opened = await context.newPage();
  opened.on('pageerror', (e: Error) => errors.push(e.message));
  opened.on('console', (m: any) => m.type() === 'error' && !(expected && m.text().includes(expected)) && errors.push(m.text()));
  opened.on('dialog', (d: any) => d.accept());
  return opened;
}

const page = await newPage();
let steps = 0;
async function step(what: string, work: () => Promise<void>) {
  try {
    await work();
    assert.deepEqual(errors, [], 'no errors in the console');
    console.log(`ok  ${++steps}. ${what}`);
  } catch (error) {
    await page.screenshot({ path: join(tmpdir(), 'sightline-failure.png') });
    console.error(`FAILED: ${what}\nPicture: ${join(tmpdir(), 'sightline-failure.png')}`);
    throw error;
  }
}
const shot = async (file: string) => process.env.SHOTS && page.screenshot({ path: join(process.env.SHOTS, `${file}.png`) });

const [, ...hires] = parseCsv(await readFile(here('../samples/bike-hire.csv'), 'utf8')).rows;
const total = (rows: string[][]) => rows.reduce((t, r) => t + Number(r[4]), 0);
const figure = (n: number) => n.toLocaleString('en-US');
const at = (station: string, rows = hires) => rows.filter((r) => r[1] === station);
const addChart = (kind: string) => page.getByRole('group', { name: 'Add a chart' }).getByRole('button', { name: kind }).click();
const card = (title: string) => page.getByRole('article', { name: title, exact: true });
const count = () => page.locator('.count').textContent();

try {
  await step('the first page offers the sample tables', async () => {
    await page.goto(home);
    await page.getByRole('button', { name: /Shop prices/ }).waitFor();
    await shot('start');
  });

  await step('a table opens on its own, before any chart', async () => {
    await page.getByRole('button', { name: /Bike hires/ }).click();
    await page.getByRole('grid').waitFor();
    assert.equal(await count(), '2,400 rows');
    assert.equal(await page.locator('.charts').count(), 0);
    assert.equal(await page.locator('#cell-0-6').textContent(), hires[0][6]);
    await shot('table');
  });

  await step('a bar shows the right total when it is pointed at', async () => {
    await addChart('Bar');
    const drawing = card('Total minutes by station').locator('.drawing');
    for (const [i, station] of ['Lakeside', 'Old Mill'].entries()) {
      const bar = await drawing.locator('path.bar').nth(i).boundingBox();
      await page.mouse.move(bar.x + 5, bar.y + bar.height / 2);
      const tip = await drawing.locator('.tooltip').textContent();
      assert.ok(tip.startsWith(station) && tip.includes(figure(total(at(station)))) && tip.includes(`${figure(at(station).length)} rows`), tip);
    }
  });

  await step('every kind of chart draws', async () => {
    await page.getByRole('button', { name: 'Done' }).click();
    for (const [kind, title, mark, marks] of [
      ['Line', 'Total minutes by date', 'path.line', 1], ['Pie', 'Total minutes by station', 'path.slice', 6],
      ['Scatter', 'Distance (km) against minutes', 'circle.dot', 2400], ['Histogram', 'How minutes is spread', 'path.bar', 10],
    ] as const) {
      await addChart(kind);
      const drawn = await card(title).first().locator(mark).count();
      assert.ok(drawn >= marks, `${kind}: ${drawn}`);
    }
  });

  await step('the arrow keys read out the values', async () => {
    const histogram = card('How minutes is spread');
    await histogram.locator('.drawing').focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    assert.match(await histogram.locator('[aria-live]').textContent(), /\d+ to \d+: [\d,]+ rows?/);
    await page.keyboard.press('Escape');
    assert.equal(await histogram.locator('.tooltip').count(), 0);
  });

  await step('a filter changes the table and every chart together', async () => {
    await page.getByRole('button', { name: 'Add filter' }).click();
    await page.getByLabel('Value').fill('lakeside');
    const lake = at('Lakeside');
    assert.equal(await count(), `${figure(lake.length)} of 2,400 rows`);
    assert.equal(await page.locator('circle.dot').count(), lake.length);
    const bars = page.locator('article').last();
    await bars.getByRole('button', { name: 'Numbers' }).click();
    assert.equal(await bars.locator('.numbers tbody tr').count(), 1);
    assert.equal(await bars.locator('.numbers td').textContent(), figure(total(lake)));
    await bars.getByRole('button', { name: 'Numbers' }).click();
    await shot('filtered');
  });

  await step('exporting writes the rows that are showing', async () => {
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export CSV' }).click()]);
    assert.equal(download.suggestedFilename(), 'Bike hires.csv');
    assert.deepEqual(parseCsv(await readFile(await download.path(), 'utf8')).rows, [BIKE_HEADER, ...at('Lakeside')]);
    await page.getByRole('button', { name: 'Remove the filter on Station' }).click();
    assert.equal(await count(), '2,400 rows');
  });

  await step('editing a cell changes the chart, and a slip is marked rather than hidden', async () => {
    const before = total(at('Clock Tower'));
    const bars = page.locator('article').last();
    await bars.getByRole('button', { name: 'Numbers' }).click();
    const shown = () => bars.locator('tr', { hasText: 'Clock Tower' }).locator('td').textContent();
    assert.equal(await shown(), figure(before));
    const edit = async (text: string) => {
      await page.locator('#cell-0-4').dblclick();
      await page.locator('.cell-editor').fill(text);
      await page.keyboard.press('Enter');
    };
    await edit('1038');
    assert.equal(await shown(), figure(before + 1000));
    await edit('lots');
    assert.equal(await shown(), figure(before - 38));
    assert.equal(await page.locator('.cell.unreadable').count(), 1);
    await edit('38');
    assert.equal(await shown(), figure(before));
    await page.locator('#cell-0-4').dblclick();
    await page.locator('.cell-editor').fill('999');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#cell-0-4').textContent(), '38');
    await bars.getByRole('button', { name: 'Numbers' }).click();
  });

  await step('the keyboard moves around the table and edits it', async () => {
    await page.locator('#cell-0-1').click();
    await page.getByRole('grid').focus();
    for (const key of ['ArrowDown', 'ArrowRight', 'Enter']) await page.keyboard.press(key);
    assert.equal(await page.locator('.cell-editor').inputValue(), hires[1][2]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('PageDown');
    await page.keyboard.press('PageDown');
    const active = await page.getByRole('grid').getAttribute('aria-activedescendant');
    assert.ok(await page.locator(`#${active}`).isVisible());
  });

  await step('headings sort up, down and back', async () => {
    const heading = page.getByRole('button', { name: 'Minutes', exact: true });
    const top = () => page.locator('[role=row][aria-rowindex="2"] .cell').nth(4).textContent();
    await page.getByRole('grid').evaluate((e: HTMLElement) => (e.scrollTop = 0));
    const minutes = hires.map((r) => Number(r[4]));
    await heading.click();
    assert.equal(await top(), String(Math.min(...minutes)));
    await heading.click();
    assert.equal(await top(), String(Math.max(...minutes)));
    await heading.click();
    assert.equal(await top(), hires[0][4]);
  });

  await step('a column can be renamed and read another way, and charts follow', async () => {
    await page.getByRole('columnheader', { name: /Minutes/ }).hover();
    await page.getByRole('button', { name: 'Minutes settings' }).click();
    await page.getByLabel('Name', { exact: true }).fill('Ride time');
    await page.keyboard.press('Enter');
    await card('Total ride time by date').waitFor();
    await page.getByRole('button', { name: 'Ride time settings' }).click();
    await page.getByLabel('Read as').selectOption('text');
    await page.getByText('A histogram needs a number column, and Ride time is not one.').waitFor();
    await page.getByLabel('Read as').selectOption('number');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.column-menu').count(), 0);
    assert.equal(await page.locator('circle.dot').count(), 2400);
  });

  await step('work can be saved and opened again', async () => {
    const titles = await page.locator('.chart-card h2').allTextContents();
    await page.getByLabel('Workspace name').fill('Summer check');
    await page.keyboard.press('Control+s');
    await page.getByText('Saved', { exact: true }).waitFor();
    await page.reload();
    await page.getByRole('button', { name: 'Open', exact: true }).click();
    await page.getByRole('button', { name: /^Summer check/ }).click();
    await page.getByRole('grid').waitFor();
    assert.deepEqual(await page.locator('.chart-card h2').allTextContents(), titles);
    assert.equal(await page.locator('.save-state').textContent(), 'Saved');
  });

  await step('saving over newer work from another tab is refused', async () => {
    const other = await newPage();
    await other.goto(home);
    await other.getByRole('button', { name: 'Open', exact: true }).click();
    await other.getByRole('button', { name: /^Summer check/ }).click();
    await other.getByLabel('Workspace name').fill('Other tab');
    await other.getByRole('button', { name: 'Save' }).click();
    await other.getByText('Saved', { exact: true }).waitFor();
    await other.close();
    expected = '409';
    await page.getByLabel('Workspace name').fill('This tab');
    await page.getByRole('button', { name: 'Save' }).click();
    await page.getByRole('alert').getByText(/saved somewhere else/).waitFor();
    assert.equal(await page.locator('.save-state').textContent(), 'Not saved');
    expected = '';
  });

  await step('a pasted table is treated as text, never as page code', async () => {
    await page.getByRole('button', { name: 'Paste table' }).click();
    await page.getByLabel('Table text').fill('<b>Name</b>\tScore\n<img src=x onerror=alert(1)>\t5\n"a ""b"""\t7');
    await page.getByRole('button', { name: 'Use this table' }).click();
    assert.equal(await page.locator('#cell-0-0').textContent(), '<img src=x onerror=alert(1)>');
    await addChart('Bar');
    await card('Total score by <b>Name</b>').waitFor();
    assert.equal(await page.locator('img').count(), 0);
  });

  await step('a messy CSV file opens with a warning', async () => {
    const file = join(folder, 'messy.csv');
    await writeFile(file, 'Day;Cost\r\n03/04/2026;₹1,20,000\r\n04/04/2026;"₹500');
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByRole('alert').getByText(/quote opened in row 3/).waitFor();
    assert.equal(await page.locator('#cell-0-1').textContent(), '₹120,000');
    await page.getByRole('button', { name: 'Day settings' }).click({ force: true });
    await page.getByText('Day first is assumed').waitFor();
    await page.keyboard.press('Escape');
  });

  await step('50,000 rows scroll to the very end', async () => {
    const file = join(folder, 'big.csv');
    await writeFile(file, writeCsv([BIKE_HEADER, ...bikeHires(50_000)]));
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByText('50,000 rows', { exact: true }).waitFor();
    await page.getByRole('grid').evaluate((e: HTMLElement) => (e.scrollTop = e.scrollHeight));
    await page.locator('#cell-49999-0').waitFor();
    assert.ok((await page.locator('.table-row').count()) < 60, 'only the rows on screen are in the page');
    await addChart('Scatter');
    await page.getByText('Showing 4,000 of 50,000 rows').waitFor();
  });

  await step('dark mode and a narrow window both hold together', async () => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.getByRole('button', { name: 'Done' }).click();
    await shot('dark');
    await page.setViewportSize({ width: 480, height: 900 });
    await page.waitForTimeout(200);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert.equal(overflow, 0, 'the page itself does not scroll sideways');
    await shot('narrow');
  });

  console.log(`\nAll ${steps} steps passed.`);
} finally {
  await browser.close();
  server.close();
  await rm(folder, { recursive: true, force: true });
}
