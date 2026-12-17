import { describe, expect, it } from 'vitest';
import { buildAtlasIndex, type AtlasData } from '@/lib/anatomy/index';
import { createAtlasStore } from '@/state/atlas';
import { attachUrlSync, type HistoryAdapter } from '@/state/urlSync';
import syntheticAtlasJson from '../fixtures/synthetic-atlas.json';

function makeIndex() {
  return buildAtlasIndex(structuredClone(syntheticAtlasJson) as unknown as AtlasData);
}

function createFakeHistory(initialPathname: string, initialSearch = '', initialHash = '') {
  let pathname = initialPathname;
  let search = initialSearch;
  let hash = initialHash;
  const pushed: string[] = [];
  const replaced: string[] = [];
  const listeners = new Set<() => void>();

  const updateFromUrl = (url: string) => {
    const hashIdx = url.indexOf('#');
    const beforeHash = hashIdx >= 0 ? url.slice(0, hashIdx) : url;
    hash = hashIdx >= 0 ? url.slice(hashIdx) : '';
    const qIdx = beforeHash.indexOf('?');
    pathname = qIdx >= 0 ? beforeHash.slice(0, qIdx) : beforeHash;
    search = qIdx >= 0 ? beforeHash.slice(qIdx) : '';
  };

  const adapter: HistoryAdapter = {
    getPathname: () => pathname,
    getSearch: () => search,
    getHash: () => hash,
    pushState: (url) => {
      pushed.push(url);
      updateFromUrl(url);
    },
    replaceState: (url) => {
      replaced.push(url);
      updateFromUrl(url);
    },
    addPopStateListener: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  return {
    adapter,
    pushed,
    replaced,
    simulatePopState: (nextSearch: string) => {
      search = nextSearch;
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

describe('URL history sync adapter (src/state/urlSync.ts)', () => {
  it('normalizes invalid initial URL via replaceState once without pushing and preserves pathname', () => {
    const index = makeIndex();
    const store = createAtlasStore(index);
    const fake = createFakeHistory(
      '/3dbody/',
      '?systems=skeletal,nervous,bogus&structure=missing_id&extra=1',
    );

    const detach = attachUrlSync(store, index, fake.adapter);

    expect(fake.pushed).toEqual([]);
    expect(fake.replaced).toEqual(['/3dbody/?systems=nervous%2Cskeletal']);
    expect(store.getState().activeSystemIds).toEqual(['nervous', 'skeletal']);
    expect(store.getState().selectedId).toBeNull();

    detach();
  });

  it('leaves bare initial URL untouched and pushes deliberate store changes', () => {
    const index = makeIndex();
    const store = createAtlasStore(index);
    const fake = createFakeHistory('/3dbody/', '');

    const detach = attachUrlSync(store, index, fake.adapter);
    expect(fake.pushed).toEqual([]);
    expect(fake.replaced).toEqual([]);

    store.getState().setRegion('test_region_upper_right');
    store.getState().select('test_artery_a_right');
    // Non-URL state changes should not push history entries
    store.getState().setRelationScope('extended');
    store.getState().setRelationDepth(4);
    store.getState().hide('test_nerve_b_right');

    expect(fake.pushed).toEqual([
      '/3dbody/?region=test_region_upper_right&systems=nervous',
      '/3dbody/?region=test_region_upper_right&systems=arterial%2Cnervous&structure=test_artery_a_right',
    ]);

    detach();
  });

  it('replays popstate without pushing and cleans up listeners on detach', () => {
    const index = makeIndex();
    const store = createAtlasStore(index);
    const fake = createFakeHistory('/3dbody/', '?systems=nervous');

    const detach = attachUrlSync(store, index, fake.adapter);
    fake.simulatePopState('?region=test_region_limb_left&systems=muscular&structure=test_muscle_a_left');

    expect(fake.pushed).toEqual([]);
    expect(store.getState().regionId).toBe('test_region_limb_left');
    expect(store.getState().selectedId).toBe('test_muscle_a_left');
    expect(store.getState().activeSystemIds).toEqual(['muscular']);

    detach();

    // After detach, store changes and popstate no longer mutate history or store
    store.getState().select(null);
    expect(fake.pushed).toEqual([]);
  });
});
