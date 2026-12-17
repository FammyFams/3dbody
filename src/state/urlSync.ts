import type { AtlasIndex } from '@/lib/anatomy/index';
import { serializeUrlState } from '@/lib/urlState';
import type { AtlasStore } from './atlas';

export interface HistoryAdapter {
  getPathname(): string;
  getSearch(): string;
  getHash(): string;
  pushState(url: string): void;
  replaceState(url: string): void;
  addPopStateListener(listener: () => void): () => void;
}

export function createBrowserHistoryAdapter(): HistoryAdapter {
  return {
    getPathname: () => window.location.pathname,
    getSearch: () => window.location.search,
    getHash: () => window.location.hash,
    pushState: (url) => {
      window.history.pushState(null, '', url);
    },
    replaceState: (url) => {
      window.history.replaceState(null, '', url);
    },
    addPopStateListener: (listener) => {
      window.addEventListener('popstate', listener);
      return () => {
        window.removeEventListener('popstate', listener);
      };
    },
  };
}

function buildTargetUrl(
  store: AtlasStore,
  adapter: HistoryAdapter,
): string {
  const s = store.getState();
  const baseWithQuery = serializeUrlState(
    {
      regionId: s.regionId,
      activeSystemIds: s.activeSystemIds,
      selectedId: s.selectedId,
    },
    adapter.getPathname(),
  );
  const hash = adapter.getHash();
  return hash ? `${baseWithQuery}${hash}` : baseWithQuery;
}

function currentFullUrl(adapter: HistoryAdapter): string {
  return `${adapter.getPathname()}${adapter.getSearch()}${adapter.getHash()}`;
}

/**
 * Synchronizes an `AtlasStore` with browser history:
 * - On startup, parses `location.search` via `applyUrlState` and replaces URL once if normalized.
 * - On `popstate`, replays `applyUrlState` without pushing; replaces only if normalized.
 * - On deliberate store changes to `(regionId, activeSystemIds, selectedId)`, pushes a new history entry
 *   while preserving `location.pathname` and `location.hash`.
 */
export function attachUrlSync(
  store: AtlasStore,
  _index: AtlasIndex,
  adapter: HistoryAdapter = createBrowserHistoryAdapter(),
): () => void {
  let replaying = false;
  let lastSyncedUrl = '';

  const applyFromLocation = (): void => {
    replaying = true;
    try {
      const incomingSearch = adapter.getSearch();
      const parsed = store.getState().applyUrlState(incomingSearch);
      const canonicalUrl = buildTargetUrl(store, adapter);
      const currentUrl = currentFullUrl(adapter);

      // Replace invalid/unsorted URLs or when pick resolution enabled another system;
      // leave a clean bare URL (no query string at all) untouched unless normalized.
      const hadQuery = incomingSearch.length > 0;
      if (parsed.wasNormalized || (hadQuery && canonicalUrl !== currentUrl)) {
        adapter.replaceState(canonicalUrl);
        lastSyncedUrl = canonicalUrl;
      } else {
        lastSyncedUrl = currentUrl;
      }
    } finally {
      replaying = false;
    }
  };

  applyFromLocation();

  const removePopState = adapter.addPopStateListener(() => {
    applyFromLocation();
  });

  const unsubscribeStore = store.subscribe((state, prevState) => {
    if (replaying) return;

    const urlStateChanged =
      state.regionId !== prevState.regionId ||
      state.selectedId !== prevState.selectedId ||
      state.activeSystemIds.length !== prevState.activeSystemIds.length ||
      state.activeSystemIds.some((id, idx) => id !== prevState.activeSystemIds[idx]);

    if (!urlStateChanged) {
      return;
    }

    const nextUrl = buildTargetUrl(store, adapter);
    if (nextUrl === lastSyncedUrl) {
      return;
    }

    lastSyncedUrl = nextUrl;
    adapter.pushState(nextUrl);
  });

  return () => {
    removePopState();
    unsubscribeStore();
  };
}
