import { expect, type Page } from '@playwright/test';
import type { FakeDrive } from './fakeDrive';

// Made-up plans of people I follow (PPL-3, PPL-4), and the steps to follow one.

export const cell = (page: Page, date: string) => page.locator(`[data-date="${date}"]`);
const STAMP = '2027-01-01T00:00:00.000Z';

/** A plan of someone's, with blocks of annual leave as [start, end, status]. */
export function planOf(sub: string, name: string, blocks: readonly (readonly [string, string, string])[]) {
  const meta = { createdAt: STAMP, updatedAt: STAMP };
  return {
    schemaVersion: 1,
    owner: { googleSub: sub },
    settings: { lang: 'ro', updatedAt: STAMP },
    people: { m: { id: 'm', ...meta, name, color: '#000', hasAccount: true } },
    leaveTypes: {
      t: {
        id: 't',
        ...meta,
        key: 'annual',
        name: { ro: 'Concediu de odihnă', en: 'Annual leave' },
        color: '#e05a9a',
        budget: 'annual',
        needsApproval: true,
      },
    },
    blocks: Object.fromEntries(
      blocks.map(([start, end, status], i) => [`b${i}`, { id: `b${i}`, ...meta, personId: 'm', typeId: 't', start, end, status }]),
    ),
  };
}

/** Mihai's plan: approved 8–12 March 2027, an idea on 22–23 March. */
export const mihaisPlan = () =>
  planOf('mihai', 'Mihai', [
    ['2027-03-08', '2027-03-12', 'approved'],
    ['2027-03-22', '2027-03-23', 'idea'],
  ]);

/** Opens the app on 1 March 2027, signed in to the fake Drive. */
export async function open(page: Page, drive: FakeDrive) {
  await page.clock.install({ time: new Date('2027-03-01T10:00:00') });
  await drive.attach(page);
  await page.goto('./');
  await expect(page.getByRole('grid')).toBeVisible();
}

/** Follows a shared plan through the fake picker, and waits until the picker has picked it. */
export async function follow(page: Page, id: string) {
  await page.evaluate((pick) => ((window as unknown as { fakePick: unknown }).fakePick = pick), { id, name: 'vacation-planner.json' });
  await page.getByRole('button', { name: 'Urmărește un plan…' }).click();
  await page.waitForFunction(() => !(window as unknown as { fakePick?: unknown }).fakePick);
}
