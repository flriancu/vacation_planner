import { expect, test, type Page } from '@playwright/test';
import { FakeDrive } from './fakeDrive';
import { cell, follow, mihaisPlan, open, planOf } from './people.fixtures';

// Following someone's shared plan (PPL-3) and their mark under my days (PPL-4), against a fake
// Drive and a fake Google picker.
test.skip(({ isMobile }) => isMobile, 'the same panel sits in the Legend toggle on phones');

const marks = (page: Page, date: string) => cell(page, date).locator('.marks .mark');
/** The marks under a day, by their classes: "mark-0 mark-2". */
const marksOn = async (page: Page, date: string) =>
  (await marks(page, date).evaluateAll((ms) => ms.map((m) => m.getAttribute('class')!.replace('mark ', '')))).join(' ');
/** The marks stored in my plan, by the name of the file followed. */
const storedMarks = (drive: FakeDrive) =>
  Object.values(drive.content().following as Record<string, { driveFileId: string; mark?: number }>)
    .map((f) => `${f.driveFileId}:${f.mark}`)
    .sort()
    .join(' ');

async function leave(page: Page, from: string, to: string) {
  await cell(page, from).click();
  await cell(page, to).click();
  const dialog = page.getByRole('dialog', { name: 'Concediu nou' });
  await dialog.getByRole('radio', { name: 'Aprobat' }).check();
  await dialog.getByRole('button', { name: 'Salvează' }).click();
  await expect(dialog).toBeHidden();
}

test('a followed plan shows as a mark under my days, named in the legend and the tooltip', async ({ page }) => {
  const drive = new FakeDrive();
  const mihai = drive.addShared(mihaisPlan());
  await open(page, drive);
  await expect(page.getByText('Nu urmărești planul nimănui.')).toBeVisible();
  await follow(page, mihai);

  const panel = page.locator('.people');
  await expect(panel).toContainText('Mihai');
  await expect(panel.locator('.person-mark .mark-0')).toHaveCount(1);
  await expect(panel).toContainText('Semnul fiecăruia apare sub zi');
  await expect.poll(() => marksOn(page, '2027-03-10')).toBe('mark-0');
  // An idea draws no mark; the day's words still say it.
  await expect(marks(page, '2027-03-22')).toHaveCount(0);
  await expect(cell(page, '2027-03-22')).toHaveAttribute('data-tip', /Mihai: Concediu de odihnă \(idee\)/);
  await expect(cell(page, '2027-03-10')).toHaveAttribute('data-tip', /Mihai: Concediu de odihnă \(aprobat\)/);
  // The side pane stays in view at this width: no switches above the days.
  await expect(page.getByRole('group', { name: 'Pe calendar:' })).toHaveCount(0);

  // My leave on the same days: the day's words say everyone is off.
  await leave(page, '2027-03-09', '2027-03-11');
  await expect(cell(page, '2027-03-10')).toHaveAttribute('data-tip', /Toți cei afișați și tu sunteți liberi/);
  await expect(cell(page, '2027-03-08')).not.toHaveAttribute('data-tip', /liberi/); // I work that day

  // Switched off: no mark, still followed, and it syncs (it's in my plan).
  await panel.getByRole('checkbox').uncheck();
  await expect(marks(page, '2027-03-10')).toHaveCount(0);
  await expect(panel).toContainText('ascuns');
  await expect.poll(() => Object.values(drive.content().following as Record<string, { hidden?: boolean }>)[0]?.hidden).toBe(true);
});

test('each person keeps their mark when someone else is hidden or shown again', async ({ page }) => {
  const drive = new FakeDrive();
  const march = [['2027-03-08', '2027-03-12', 'approved']] as const;
  const ids = ['mihai', 'ioana', 'dan'].map((sub) => drive.addShared(planOf(sub, sub[0]!.toUpperCase() + sub.slice(1), march), sub));
  await open(page, drive);
  for (const id of ids) await follow(page, id);
  const rows = page.locator('.people li');
  await expect(rows).toHaveCount(3);
  await expect.poll(() => marksOn(page, '2027-03-10')).toBe('mark-0 mark-1 mark-2');

  await page.locator('.people').getByRole('checkbox').first().uncheck();
  await expect.poll(() => marksOn(page, '2027-03-10')).toBe('mark-1 mark-2');
  await expect(rows.filter({ hasText: 'Ioana' }).locator('.person-mark .mark-1')).toHaveCount(1);
  await expect(rows.filter({ hasText: 'Dan' }).locator('.person-mark .mark-2')).toHaveCount(1);
  // Stored in my plan, so every device draws the same marks.
  await expect.poll(() => storedMarks(drive)).toBe(ids.map((id, i) => `${id}:${i}`).join(' '));

  await page.locator('.people').getByRole('checkbox').first().check();
  await expect.poll(() => marksOn(page, '2027-03-10')).toBe('mark-0 mark-1 mark-2');
});

test('marks sit centred under the number whatever their count, and the number never moves', async ({ page }) => {
  const drive = new FakeDrive();
  // Monday 8 to Friday 12 March: one more person off each day from the 8th to the 11th.
  const starts = ['2027-03-08', '2027-03-09', '2027-03-10', '2027-03-11'];
  const ids = starts.map((start, i) => drive.addShared(planOf(`p${i}`, `P${i}`, [[start, '2027-03-12', 'planned']]), `p${i}`));
  await open(page, drive);
  for (const id of ids) await follow(page, id);
  await expect.poll(() => marksOn(page, '2027-03-11')).toBe('mark-0 mark-1 mark-2 mark-3');

  const week = ['2027-03-08', '2027-03-09', '2027-03-10', '2027-03-11', '2027-03-12', '2027-03-13'];
  const numberTops = new Set<number>();
  for (const [i, date] of week.entries()) {
    await expect(marks(page, date)).toHaveCount(date === '2027-03-13' ? 0 : Math.min(i + 1, 4));
    const day = (await cell(page, date).boundingBox())!;
    const num = (await cell(page, date).locator('.num').boundingBox())!;
    numberTops.add(Math.round(num.y - day.y));
    if (date === '2027-03-13') continue;
    const row = (await cell(page, date).locator('.marks').boundingBox())!;
    const first = (await marks(page, date).first().boundingBox())!;
    const last = (await marks(page, date).last().boundingBox())!;
    // The marks' centre is the number's, and they stay inside the day.
    expect(Math.abs((first.x + last.x + last.width) / 2 - (num.x + num.width / 2))).toBeLessThanOrEqual(1);
    expect(first.x).toBeGreaterThanOrEqual(day.x);
    expect(last.x + last.width).toBeLessThanOrEqual(day.x + day.width);
    expect(row.y).toBeGreaterThan(num.y + num.height - 1);
  }
  expect([...numberTops]).toHaveLength(1);
});

test('a plan that stops being readable says so and is no longer drawn', async ({ page }) => {
  const drive = new FakeDrive();
  const mihai = drive.addShared(mihaisPlan());
  await open(page, drive);
  await follow(page, mihai);
  await expect(marks(page, '2027-03-10')).toHaveCount(1);
  drive.files.delete(mihai); // sharing stopped
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('.people')).toContainText('nu se poate citi: nu mai e împărțit cu tine sau a fost șters');
  await expect(marks(page, '2027-03-10')).toHaveCount(0);
});

test('"everyone off" is said only when every plan shown has loaded', async ({ page }) => {
  const drive = new FakeDrive();
  const mihai = drive.addShared(mihaisPlan());
  await open(page, drive);
  await leave(page, '2027-03-09', '2027-03-11');
  await follow(page, mihai);
  await expect(cell(page, '2027-03-10')).toHaveAttribute('data-tip', /Toți cei afișați și tu sunteți liberi/);
  await follow(page, 'shared-404'); // a plan that can't be read: nobody knows if they are off
  await expect(page.locator('.people')).toContainText('nu se poate citi');
  await expect(cell(page, '2027-03-10')).not.toHaveAttribute('data-tip', /liberi/);
});

test('two quick clicks on "Follow" follow the plan once, and an unfollow can be undone', async ({ page }) => {
  const drive = new FakeDrive();
  const mihai = drive.addShared(mihaisPlan());
  await open(page, drive);
  await page.evaluate((pick) => ((window as unknown as { fakePick: unknown }).fakePick = pick), {
    id: mihai,
    name: 'vacation-planner.json',
  });
  await page.getByRole('button', { name: 'Urmărește un plan…' }).dblclick();
  const panel = page.locator('.people');
  const row = panel.getByRole('listitem').filter({ hasText: 'Mihai' });
  await expect(row.locator('.person-mark .mark-0')).toHaveCount(1);
  await expect(row).toHaveCount(1);
  await panel.getByRole('button', { name: /Nu mai urmări planul lui Mihai/ }).click();
  await expect(page.getByText('Nu mai urmărești planul lui Mihai.')).toBeVisible();
  await page.getByRole('button', { name: 'Anulează' }).click();
  await expect(row.locator('.person-mark .mark-0')).toHaveCount(1);
});

test('a copy of my own plan shared back to me is not drawn as someone else', async ({ page }) => {
  const drive = new FakeDrive();
  const copy = drive.addShared({ ...mihaisPlan(), owner: { googleSub: 'u1' } });
  await open(page, drive);
  await follow(page, copy);
  await expect(page.locator('.people')).toContainText('e tot planul tău');
  await expect(marks(page, '2027-03-10')).toHaveCount(0);
});

test('my own plan is not followed', async ({ page }) => {
  const drive = new FakeDrive();
  await open(page, drive);
  const mine = [...drive.files.keys()][0]!;
  await follow(page, mine);
  await expect(page.locator('.people')).toContainText('Acesta e planul tău.');
});

test('sharing my plan: add someone, see them, stop', async ({ page }) => {
  const drive = new FakeDrive();
  await open(page, drive);
  await page.getByRole('button', { name: 'Setări' }).click();
  await page.getByRole('button', { name: 'Împarte planul…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Împarte planul' });
  await expect(dialog).toContainText('Planul nu e împărțit cu nimeni.');
  // The browser doesn't offer my own address here: the plan is for someone else.
  await expect(dialog.getByLabel('Adresa de e-mail')).toHaveAttribute('autocomplete', 'off');
  await dialog.getByLabel('Adresa de e-mail').fill('mihai@example.test');
  await dialog.getByRole('button', { name: 'Împarte', exact: true }).click();
  await expect(dialog).toContainText('Gata: mihai@example.test îți poate vedea planul.');
  await expect(dialog.locator('.shares')).toContainText('mihai@example.test');
  const file = [...drive.files.keys()][0]!;
  expect(drive.shares.get(file)).toEqual([{ id: 'perm-1', emailAddress: 'mihai@example.test' }]);
  await dialog.getByRole('button', { name: 'Nu mai împărți planul cu mihai@example.test' }).click();
  await expect(dialog).toContainText('Planul nu e împărțit cu nimeni.');
});

test('the share dialog tells the truth about who has the plan', async ({ page }) => {
  const drive = new FakeDrive();
  drive.failShareLists = 1;
  drive.otherAccess.push(
    { id: 'link', type: 'anyone', role: 'reader' },
    { id: 'org', type: 'domain', role: 'reader' }, // Drive left the domain's name out
    { id: 'boss', type: 'user', role: 'writer', emailAddress: 'boss@example.test' },
  );
  await open(page, drive);
  await page.getByRole('button', { name: 'Setări' }).click();
  await page.getByRole('button', { name: 'Împarte planul…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Împarte planul' });
  // A list that couldn't be read is never "shared with nobody".
  await expect(dialog).toContainText('Nu s-a putut afla cu cine e împărțit planul.');
  await expect(dialog).not.toContainText('nu e împărțit cu nimeni');
  await dialog.getByRole('button', { name: 'Încearcă din nou' }).click();
  // Access given in Drive shows too, and what more than reading it allows.
  await expect(dialog.locator('.shares')).toContainText('Oricine are linkul');
  await expect(dialog.locator('.shares')).toContainText('Toți dintr-un domeniu');
  await expect(dialog.locator('.shares')).toContainText('boss@example.test — poate și modifica');
  // My own address, and one that already has it, are not sent to Google.
  await dialog.getByLabel('Adresa de e-mail').fill('ana@example.test');
  await dialog.getByRole('button', { name: 'Împarte', exact: true }).click();
  await expect(dialog).toContainText('Aceasta e adresa ta');
  await dialog.getByLabel('Adresa de e-mail').fill('BOSS@example.test');
  await dialog.getByRole('button', { name: 'Împarte', exact: true }).click();
  await expect(dialog).toContainText('Planul e deja împărțit cu BOSS@example.test.');
  expect(drive.shares.get([...drive.files.keys()][0]!) ?? []).toEqual([]);
});

test('stopping a share that is already gone just takes it off the list', async ({ page }) => {
  const drive = new FakeDrive();
  await open(page, drive);
  await page.getByRole('button', { name: 'Setări' }).click();
  await page.getByRole('button', { name: 'Împarte planul…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Împarte planul' });
  await dialog.getByLabel('Adresa de e-mail').fill('mihai@example.test');
  await dialog.getByRole('button', { name: 'Împarte', exact: true }).click();
  await expect(dialog.locator('.shares')).toContainText('mihai@example.test');
  drive.shares.set([...drive.files.keys()][0]!, []); // removed in Drive meanwhile
  await dialog.getByRole('button', { name: 'Nu mai împărți planul cu mihai@example.test' }).click();
  await expect(dialog).toContainText('Planul nu e împărțit cu nimeni.');
  await expect(dialog).not.toContainText('nu mai există');
});
