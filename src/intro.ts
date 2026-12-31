/** Home's heading and lede, also what the panel shows while the app loads. */

import { escapeHtml } from 'gtfs-zone-web-common/util/escape-html';
import { t } from './i18n/messages';

export function introHtml(): string {
  return `
    <section class="space-y-3 text-sm">
      <h1 class="text-lg font-semibold">${escapeHtml(t('home.title'))}</h1>
      <p>${escapeHtml(t('home.lede'))}</p>
    </section>`;
}
