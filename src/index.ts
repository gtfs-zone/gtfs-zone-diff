// Mounts the shell markup; must stay the first import.
import './shell';
import 'maplibre-gl/dist/maplibre-gl.css';
import { loadFeedCatalog } from 'gtfs-zone-web-common/gtfs/feed-catalog';
import { BottomSheetController } from 'gtfs-zone-web-common/ui/bottom-sheet';
import {
  setHelpPages,
  showHelpModal,
  showHelpPageOnce,
} from 'gtfs-zone-web-common/ui/help-modal';
import {
  HELP_GROUP_ORDER,
  setHelpRuntimeData,
} from 'gtfs-zone-web-common/ui/help-pages';
import {
  renderDockIcons,
  renderNavbarActions,
} from 'gtfs-zone-web-common/ui/navbar-actions';
import { notify } from 'gtfs-zone-web-common/ui/notification-system';
import {
  PanelResizer,
  restorePanelWidth,
} from 'gtfs-zone-web-common/ui/panel-resizer';
import { SearchController } from 'gtfs-zone-web-common/ui/search-controller';
import { ThemeController } from 'gtfs-zone-web-common/ui/theme-controller';
import { initFieldTooltipPortal } from 'gtfs-zone-web-common/util/tooltip-position';
import { t } from './i18n/messages';
import { MapController } from './map-controller';
import { HELP_PAGES } from './modules/help-pages';
import { DOCK_ICONS, NAVBAR_ACTIONS } from './modules/navbar-action-list';
import { createPageStateManager } from './modules/page-state';
import { CompareFailedError, DiffSession } from './modules/diff-client';
import { compareInput, parseCache, recordSides } from './modules/feed-cache';
import {
  PROGRESS_ID,
  renderProgress,
  stampStep,
  type CompareState,
} from './modules/compare-status';
import { EntityCache } from './modules/entity-cache';
import { runExport, setExportCap } from './modules/export-actions';
import type { PageContext } from './modules/page-context';
import type { MapHover } from './modules/map-layers';
import { MapView } from './modules/map-view';
import { createPanel, crumbsFor } from './modules/panel-view';
import { SearchEntries } from './modules/search-entries';
import { pickSource } from './modules/source-picker';
import {
  paramsToSources,
  sourcesToParams,
  SIDES,
  type Side,
  type Sources,
} from './modules/sources';
import type { SideStored } from './engine/types';
import type { PageLocation, PageState } from './types/page-state';

// --- Shell -------------------------------------------------------------------

renderNavbarActions(document.getElementById('navbar-actions')!, NAVBAR_ACTIONS);
renderDockIcons(DOCK_ICONS);
document.title = t('app.title');

const appContainer = document.querySelector<HTMLElement>('.app-container')!;
restorePanelWidth(appContainer);
notify.initialize();
new ThemeController().initialize();
initFieldTooltipPortal();

const mapCtrl = new MapController((props) => {
  switch (props.page) {
    case 'stop':
      navigate({ type: 'stop', stop_id: props.id });
      break;
    case 'shape':
      navigate({ type: 'shape', shape_id: props.id });
      break;
    case 'trip':
      navigate({ type: 'trip', trip_id: props.id });
      break;
  }
}, goUp);
try {
  mapCtrl.initialize('map');
} catch (e) {
  console.error('[map] failed to initialize:', e);
  document.getElementById('map')!.innerHTML =
    `<div class="h-full flex items-center justify-center p-6 text-center text-sm opacity-70">${t('app.noWebgl')}</div>`;
}
// The screenshot specs in e2e/ wait on this map.
(window as unknown as { gtfsDiff: unknown }).gtfsDiff = { mapCtrl };
new PanelResizer(appContainer, mapCtrl);
const mapView = new MapView(mapCtrl);

setHelpPages(HELP_PAGES, HELP_GROUP_ORDER);
setHelpRuntimeData({ version: __APP_VERSION__, shortcuts: [] });
document.getElementById('app-version')!.textContent = __APP_VERSION__;

// --- State -------------------------------------------------------------------

const pages = createPageStateManager();
let sources: Sources = { a: null, b: null };
let session: DiffSession | null = null;
/** The sources the running or finished comparison was started with. */
let compared: Sources = { a: null, b: null };
let compareState: CompareState = { status: 'idle' };
let exporting = false;
const entities = new EntityCache(() => refresh());
const searchEntries = new SearchEntries();
const searchController = new SearchController<PageLocation>({
  getGroups: () =>
    searchEntries.get(compareState.status === 'done' ? session : null),
  onSelect: (location) => navigate(location),
});
searchController.initialize();
const searchCard = document.getElementById('map-search-card');

function context(): PageContext {
  return {
    sources,
    compare: compareState,
    session,
    entities,
    exporting,
    href: (state: PageLocation) => `#${pages.buildHash(state)}`,
  };
}

const panel = createPanel(document.getElementById('panel-content')!, {
  context,
  navigate: (state) => navigate(state),
  action: (action, arg) => onAction(action, arg),
});

/** The map features a panel link opens: a stop, trip or shape page. */
function linkHover(link: HTMLAnchorElement | null): MapHover | null {
  const hash = link?.getAttribute('href');
  if (!hash?.startsWith('#')) {
    return null;
  }
  const state = pages.urlToPageState(hash.slice(1));
  switch (state.type) {
    case 'stop':
      return { page: 'stop', id: state.stop_id };
    case 'trip':
      return { page: 'trip', id: state.trip_id };
    case 'shape':
      return { page: 'shape', id: state.shape_id };
    default:
      return null;
  }
}

// Hovering a row's link lights up its features on the map.
const panelContent = document.getElementById('panel-content')!;
let hoverLink: HTMLAnchorElement | null = null;
const onPanelHover = (e: MouseEvent): void => {
  const link =
    (e.target as Element | null)?.closest<HTMLAnchorElement>('a[href]') ?? null;
  if (link !== hoverLink) {
    hoverLink = link;
    mapCtrl.setHover(linkHover(link));
  }
};
panelContent.addEventListener('mouseover', onPanelHover);
panelContent.addEventListener('mouseleave', () => {
  hoverLink = null;
  mapCtrl.setHover(null);
});

/** Show the current page from the top, with its trail. */
function render(): void {
  const state = pages.getPageState();
  panel.show(state, crumbsFor(context(), state));
  mapView.update(context(), state);
}

/** Redraw the current page in place: its data changed, not the page. */
function refresh(): void {
  const state = pages.getPageState();
  panel.setBreadcrumbs(crumbsFor(context(), state));
  panel.queueRender();
  mapView.update(context(), state);
}

/** `redraw` false when the caller redraws itself. */
function setCompareState(next: CompareState, redraw = true): void {
  compareState = next;
  // Nothing to search until both feeds are compared.
  if (next.status !== 'done') {
    searchController.clearSearch();
  }
  searchCard?.classList.toggle('hidden', next.status !== 'done');
  if (redraw) {
    refresh();
  }
}

/**
 * Compare the current sources in a new worker, releasing the previous one.
 * Does nothing when they are the ones already compared, unless `force`.
 */
function startCompare(force = false): void {
  if (!force && compared.a === sources.a && compared.b === sources.b) {
    return;
  }
  session?.release();
  session = null;
  compared = { ...sources };
  const a = compareInput(sources.a);
  const b = compareInput(sources.b);
  if (!a || !b) {
    setCompareState({ status: 'idle' }, false);
    return;
  }
  const own = new DiffSession(
    a,
    b,
    {},
    (progress) => {
      if (session !== own || compareState.status !== 'running') {
        return;
      }
      const started = stampStep(compareState.started, progress);
      compareState = { status: 'running', progress, started };
      // Patch the steps in place when shown; the rest of the page is unchanged.
      const box = document.getElementById(PROGRESS_ID);
      if (box) {
        box.innerHTML = renderProgress(progress, started);
      } else {
        refresh();
      }
    },
    (stored) => {
      if (session === own) {
        void keepStored(stored);
      }
    }
  );
  session = own;
  setCompareState(
    { status: 'running', progress: null, started: stampStep({}, null) },
    false
  );
  own.done.then(
    (result) => {
      if (session === own) {
        setCompareState({ status: 'done', result });
      }
    },
    (err: unknown) => {
      if (session !== own) {
        return;
      }
      console.error('[compare] failed', err);
      own.release();
      // A stored upload that cannot be restored cannot be parsed again.
      const side = err instanceof CompareFailedError ? err.side : null;
      const src = side ? compared[side] : null;
      if (src?.kind === 'upload') {
        void parseCache.delete(src.id);
      }
      setCompareState({
        status: 'failed',
        side: err instanceof CompareFailedError ? err.side : null,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  );
}

/**
 * Record the stored sides in "Your feeds". An uploaded file that is now
 * stored becomes an `upload` source, which the hash can carry.
 */
async function keepStored(stored: Record<Side, SideStored>): Promise<void> {
  const ran = compared;
  const ids = await recordSides(ran, stored);
  for (const side of SIDES) {
    const err = stored[side].error;
    if (err) {
      notify.warning(
        t('source.storeFailed', {
          side: side.toUpperCase(),
          reason: err.quota ? t('source.storeQuota') : err.message,
        })
      );
    }
  }
  if (compared !== ran) {
    return;
  }
  let changed = false;
  const next = { ...sources };
  for (const side of SIDES) {
    const src = ran[side];
    const id = ids[side];
    if (src?.kind === 'file' && id && sources[side] === src) {
      next[side] = { kind: 'upload', id, label: src.label };
      changed = true;
    }
  }
  if (!changed) {
    return;
  }
  // The same feeds, now named by id: no new comparison, and the hash entry
  // is replaced, not pushed.
  sources = next;
  compared = { ...next };
  pages.setFeedParams(sourcesToParams(sources), false);
  pages.rewrite((state) => state);
  refresh();
}

/** Stop the running comparison; its sources stay until compared again. */
function cancelCompare(): void {
  if (compareState.status !== 'running') {
    return;
  }
  console.log('[compare] cancelled');
  session?.release();
  session = null;
  setCompareState({ status: 'cancelled' });
}

/** Replace both sources and write them to the hash. */
function setSources(next: Sources): void {
  sources = next;
  pages.setFeedParams(sourcesToParams(sources));
  startCompare();
  refresh();
}

function navigate(state: PageState): void {
  pages.setPageState(state);
}

/** Go to the parent crumb of the current page; no-op on home. */
function goUp(): void {
  const crumbs = crumbsFor(context(), pages.getPageState());
  const parent = crumbs.at(-2);
  if (parent) {
    navigate(parent.pageState);
  }
}

function openHelp(page?: string): void {
  navigate({ ...pages.getPageState(), modal: { type: 'help', page } });
}

async function showHelpFor(state: PageState): Promise<void> {
  if (state.modal?.type !== 'help') {
    return;
  }
  await showHelpModal(state.modal.page);
  await pages.clearModal();
}

pages.addNavigationHandler(({ to }) => {
  render();
  void showHelpFor(to);
});

/** True when the hash names other sources than the ones held. */
function sourcesChangedInHash(): boolean {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const held = sourcesToParams(sources);
  return ['a', 'b', 'cors'].some(
    (key) => (params.get(key) ?? undefined) !== held[key]
  );
}

// A hand-edited address bar or Back/Forward can name other feeds.
window.addEventListener('hashchange', () => {
  if (!sourcesChangedInHash()) {
    return;
  }
  void paramsToSources(window.location.hash.slice(1)).then((next) => {
    sources = next;
    pages.setFeedParams(sourcesToParams(sources), false);
    startCompare();
    refresh();
  });
});

async function pick(side: Side): Promise<void> {
  const next = await pickSource(side, sources[side]);
  if (next !== undefined) {
    setSources({ ...sources, [side]: next });
  }
}

function onAction(action: string, arg: string): void {
  const side = arg === 'a' || arg === 'b' ? (arg as Side) : null;
  switch (action) {
    case 'pick':
      if (side) {
        void pick(side);
      }
      break;
    case 'clear':
      if (side) {
        setSources({ ...sources, [side]: null });
      }
      break;
    case 'swap':
      setSources({ a: sources.b, b: sources.a });
      break;
    case 'cancel':
      cancelCompare();
      break;
    case 'retry':
      startCompare(true);
      refresh();
      break;
    case 'export':
      if (arg === 'v2' || arg === 'summary') {
        void exportAs(arg);
      }
      break;
    case 'help':
      openHelp(arg);
      break;
  }
}

async function exportAs(kind: 'v2' | 'summary'): Promise<void> {
  const own = session;
  if (exporting || !own || compareState.status !== 'done') {
    return;
  }
  const input = document.getElementById('export-cap');
  if (input instanceof HTMLInputElement) {
    setExportCap(input.value);
  }
  exporting = true;
  refresh();
  const note = notify.loading(t('export.working'));
  try {
    await runExport(kind, compareState.result, own, compared);
  } catch (err) {
    console.error('[export] failed', err);
    notify.error(
      t('export.failed', {
        message: err instanceof Error ? err.message : String(err),
      })
    );
  } finally {
    notify.removeNotification(note);
    exporting = false;
    refresh();
  }
}

document
  .getElementById('help-btn')!
  .addEventListener('click', () => openHelp());

document.getElementById('map-side-card')!.addEventListener('click', (e) => {
  const btn = (e.target as HTMLElement).closest<HTMLElement>(
    '[data-action="help"]'
  );
  if (btn) {
    openHelp(btn.dataset.arg);
  }
});

new BottomSheetController(document.getElementById('right-panel')!, [
  { id: 'dock-browse' },
  { id: 'dock-help', snap: null, onSelect: () => openHelp() },
]);

// --- Boot --------------------------------------------------------------------

async function boot(): Promise<void> {
  // In flight while the hash is read, so the picker opens with rows.
  void loadFeedCatalog().catch((err: unknown) =>
    console.warn('[boot] feed catalog unavailable:', err)
  );
  const pending = pages.pendingStateFromURL();
  sources = await paramsToSources(window.location.hash.slice(1));
  pages.setFeedParams(sourcesToParams(sources), false);
  pages.adoptState(pending);
  pages.syncHash();
  startCompare();
  render();

  if (pending.modal?.type === 'help') {
    await showHelpFor(pending);
  } else {
    await showHelpPageOnce('welcome', {
      continueLabel: t('help.welcome.start'),
    });
  }
}

void boot();
