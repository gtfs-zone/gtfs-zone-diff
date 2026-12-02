/**
 * Comparison stills, one test per shot, as Argos screenshots named
 * <project>/<slug>. A is web-common's MBTA demo feed, B its edited copy
 * from `next-feed.ts`; basemap from web-common's pinned fixtures.
 */

import { test } from '@playwright/test';
import { screenshot } from 'gtfs-zone-web-common/testing/helpers.js';
import { openComparison, openPage } from './diff';
import { MOVED_STOPS, REMOVED_ROUTE, SHIFTED_ROUTE } from './next-feed';

// Two MBTA-sized feeds parsed and compared before every shot.
test.setTimeout(240_000);

test.describe('desktop', () => {
  test.beforeEach(async ({ page }, testInfo) => {
    await openComparison(page, testInfo);
  });

  test('01 comparison', async ({ page }) => {
    await screenshot(page, '01-comparison');
  });

  test('02 route-1', async ({ page }) => {
    await openPage(page, { type: 'route', route: SHIFTED_ROUTE });
    await screenshot(page, '02-route-1');
  });

  test('03 route-66-removed', async ({ page }) => {
    await openPage(page, { type: 'route', route: REMOVED_ROUTE });
    await screenshot(page, '03-route-66-removed');
  });

  test('04 stop-moved', async ({ page }) => {
    await openPage(page, { type: 'stop', stop: MOVED_STOPS[1] });
    await screenshot(page, '04-stop-moved');
  });

  test('05 file-stops', async ({ page }) => {
    await openPage(page, { type: 'file', file: 'stops.txt' });
    await screenshot(page, '05-file-stops');
  });
});
