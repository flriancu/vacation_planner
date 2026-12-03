import { expect, test } from '@playwright/test';
import { FakeDrive } from './fakeDrive';
import { cell, follow, mihaisPlan, open, planOf } from './people.fixtures';

// On a phone the People panel sits behind the Legend toggle: the people I follow are also
// switches right above the days (PPL-4).
test.skip(({ isMobile }) => !isMobile, 'on a wide screen the People panel stays in view beside the days');

test('the people switches above the days show and hide each person, and scroll away with the page', async ({ page }) => {
  const drive = new FakeDrive();
  const mihai = drive.addShared(mihaisPlan());
  const ioana = drive.addShared(planOf('ioana', 'Ioana', [['2027-03-08', '2027-03-12', 'planned']]), 'ioana');
  await open(page, drive);
  await page.locator('summary', { hasText: 'Legendă' }).click();
  await follow(page, mihai);
  await follow(page, ioana);
  await page.locator('summary', { hasText: 'Legendă' }).click(); // closed again

  const chips = page.getByRole('group', { name: 'Pe calendar:' });
  const mihaiChip = chips.getByRole('button', { name: 'Mihai' });
  await expect(mihaiChip).toHaveAttribute('aria-pressed', 'true');
  await expect(chips.getByRole('button', { name: 'Ioana' })).toHaveAttribute('aria-pressed', 'true');
  await expect(cell(page, '2027-03-10').locator('.marks .mark')).toHaveCount(2);

  // Hidden, Mihai keeps his name on his switch, and Ioana keeps her mark.
  await mihaiChip.click();
  await expect(mihaiChip).toHaveAttribute('aria-pressed', 'false');
  await expect(cell(page, '2027-03-10').locator('.marks .mark')).toHaveCount(1);
  await expect(cell(page, '2027-03-10').locator('.marks .mark-1')).toHaveCount(1);
  await mihaiChip.click();
  await expect(mihaiChip).toHaveAttribute('aria-pressed', 'true');
  await expect(cell(page, '2027-03-10').locator('.marks .mark-0')).toHaveCount(1);

  // Down the year: the switches scroll away; only the weekday row stays at the top.
  await page.clock.fastForward(2000); // past the time the header stays after the app's own jump to today
  for (let i = 0; i < 40; i++) await page.evaluate(() => window.scrollBy(0, 600));
  await expect(cell(page, '2027-12-31')).toBeInViewport();
  await expect(chips).not.toBeInViewport();
  const weekdays = (await page.locator('.cal-head').boundingBox())!;
  expect(Math.abs(weekdays.y)).toBeLessThanOrEqual(1);
});
