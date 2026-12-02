/**
 * Steps for the screenshot specs, on top of the shared helpers in
 * gtfs-zone-web-common/testing: loading the MBTA demo feed as A and its
 * edited copy (`next-feed.ts`) as B, waiting for the comparison and the map,
 * and opening a page through the hash.
 */

import { expect, type Page, type TestInfo } from '@playwright/test';
import {
  FEEDS,
  fixturePath,
  loadFeedFile,
  preparePage,
  waitForMapIdle,
} from 'gtfs-zone-web-common/testing/helpers.js';
import { nextFeedZip } from './next-feed';

const MAP_PATH = 'gtfsDiff.mapCtrl.map';

/** Built once per worker; every test loads the same bytes. */
let next: Buffer | null = null;

/** Wait for the map to come to rest, then a pause for CSS transitions. */
export async function settle(page: Page, extraMs = 800): Promise<void> {
  await waitForMapIdle(page, MAP_PATH);
  await page.waitForTimeout(extraMs);
}

/** Open side `side`'s load modal from its source card. */
async function openPicker(page: Page, side: 'a' | 'b'): Promise<void> {
  await page.click(`[data-action="pick"][data-arg="${side}"]`);
  await expect(page.locator('#load-file-input')).toBeAttached();
}

/**
 * Open the app, load both feeds through the shared load modal, and wait
 * until the comparison is done (its export buttons show).
 */
export async function openComparison(
  page: Page,
  testInfo: TestInfo
): Promise<void> {
  next ??= nextFeedZip();
  await preparePage(page, testInfo, { helpPages: ['welcome'] });
  await page.goto('/');

  await openPicker(page, 'a');
  await loadFeedFile(page, fixturePath(FEEDS.mbtaDemo));

  await openPicker(page, 'b');
  await page.locator('[data-custom-url]').click();
  await page.setInputFiles('#load-file-input', {
    name: 'mbta-demo-next.zip',
    mimeType: 'application/zip',
    buffer: next,
  });
  await page
    .locator('.modal-open, dialog[open]')
    .getByRole('button', { name: 'Load', exact: true })
    .click();

  await expect(page.locator('[data-action="export"]').first()).toBeVisible({
    timeout: 150_000,
  });
  await settle(page);
}

/** Show the page `params` names, keeping the hash's source params. */
export async function openPage(
  page: Page,
  params: Record<string, string>
): Promise<void> {
  await page.evaluate((pageParams) => {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    for (const key of [...hash.keys()]) {
      if (!['a', 'b', 'cors'].includes(key)) {
        hash.delete(key);
      }
    }
    for (const [key, value] of Object.entries(pageParams)) {
      hash.set(key, value);
    }
    window.location.hash = hash.toString();
  }, params);
  await settle(page, 1500);
}
