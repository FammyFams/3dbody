import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { structureMatchesActiveSystems, type Id } from '@/lib/anatomy/index';
import {
  createProgressStore,
  emptyProgress,
  isBookmarked as progressHasBookmark,
  markStudied,
  pruneProgress,
  toggleBookmark,
  type StudyProgress,
} from '@/lib/study/progress';
import { assetUrl } from '@/lib/paths';
import {
  createAtlasStore,
  useAtlasStore,
  type AtlasState,
  type RelationScope,
} from '@/state/atlas';
import { buildStaticAtlasBundle } from '@/state/atlasData';
import { attachUrlSync } from '@/state/urlSync';
import { DEFAULT_CONTEXT_OPACITY } from '@/viewer/appearance';
import type { CameraViewPreset } from '@/viewer/frame';
import { Viewport, type CameraPresetCommand, type ViewportTheme } from '@/viewer/Viewport';
import { DetailsPanel } from './DetailsPanel';
import { LeftSidebar } from './LeftSidebar';
import { SearchCombobox } from './SearchCombobox';
import { STUDY_MODES, StudyLists, StudyModeTabs, StudyPanel, type StudyFocus, type StudyMode } from './StudyPanel';
import { WhatsNewList, WhatsNewMenu } from './WhatsNew';
import './AtlasApp.css';

const DESKTOP_MEDIA_QUERY = '(min-width: 1024px)';
const THEME_STORAGE_KEY = '3dbody-theme';

const VIEW_PRESETS: readonly {
  readonly preset: CameraViewPreset;
  readonly label: string;
  readonly ariaLabel: string;
}[] = [
  { preset: 'front', label: 'Front', ariaLabel: 'Front view' },
  { preset: 'back', label: 'Back', ariaLabel: 'Back view' },
  { preset: 'left', label: 'Left', ariaLabel: 'Left lateral view' },
  { preset: 'right', label: 'Right', ariaLabel: 'Right lateral view' },
  { preset: 'reset', label: 'Reset', ariaLabel: 'Reset 3D camera view' },
];

function getInitialTheme(): ViewportTheme {
  if (typeof document !== 'undefined') {
    const attr = document.documentElement.getAttribute('data-theme');
    if (attr === 'light' || attr === 'dark') {
      return attr;
    }
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

const MOBILE_SEARCH_ID = 'atlas-mobile-search-input';

function getInitialIsMobile(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return !window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

function detectFullscreenSupport(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.fullscreenEnabled);
}

export function AtlasApp() {
  // Composition root: build validated index and vanilla Zustand store once.
  const bundle = useMemo(() => buildStaticAtlasBundle(), []);
  const store = useMemo(() => createAtlasStore(bundle.index), [bundle.index]);

  const [studyMode, setStudyMode] = useState<StudyMode>('explore');
  const pendingSelectRef = useRef<Id | null>(null);

  // Synchronize URL query parameters (`?region=&systems=&structure=`) with browser history.
  // Paused during study modes so quiz/identify selections neither leak answers into the URL nor
  // pollute history; re-attaching restores the explore state that was last in the URL.
  useEffect(() => {
    if (studyMode !== 'explore') return undefined;
    const detach = attachUrlSync(store, bundle.index);
    if (pendingSelectRef.current !== null) {
      store.getState().select(pendingSelectRef.current);
      pendingSelectRef.current = null;
    }
    return detach;
  }, [store, bundle.index, studyMode]);

  // Local study progress (bookmarks, studied, quiz history, flashcard boxes).
  const progressStore = useMemo(
    () => createProgressStore(typeof window !== 'undefined' ? safeLocalStorage() : undefined),
    [],
  );
  const [progress, setProgress] = useState<StudyProgress>(() =>
    pruneProgress(progressStore.load(), new Set(bundle.index.structuresById.keys())),
  );
  const updateProgress = useCallback(
    (update: (p: StudyProgress) => StudyProgress) => {
      setProgress((prev) => {
        const next = update(prev);
        progressStore.save(next);
        return next;
      });
    },
    [progressStore],
  );

  const regionId = useAtlasStore(store, (s) => s.regionId);
  const activeSystemIds = useAtlasStore(store, (s) => s.activeSystemIds);
  const selectedId = useAtlasStore(store, (s) => s.selectedId);
  const hiddenIds = useAtlasStore(store, (s) => s.hiddenIds);
  const isolateIds = useAtlasStore(store, (s) => s.isolateIds);
  const relationScope = useAtlasStore(store, (s) => s.relationScope);
  const relationDepth = useAtlasStore(store, (s) => s.relationDepth);

  const atlasState = useMemo<AtlasState>(
    () => ({
      regionId,
      activeSystemIds,
      selectedId,
      hiddenIds,
      isolateIds,
      relationScope,
      relationDepth,
    }),
    [regionId, activeSystemIds, selectedId, hiddenIds, isolateIds, relationScope, relationDepth],
  );

  const [theme, setTheme] = useState<ViewportTheme>(() => getInitialTheme());
  const [isMobile, setIsMobile] = useState<boolean>(() => getInitialIsMobile());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [cameraCommand, setCameraCommand] = useState<CameraPresetCommand | null>(null);
  const [contextOpacity, setContextOpacity] = useState<number>(DEFAULT_CONTEXT_OPACITY);
  const [showSkeletonContext, setShowSkeletonContext] = useState<boolean>(true);
  const [showLabels, setShowLabels] = useState<boolean>(true);
  const [regionPickMode, setRegionPickMode] = useState<boolean>(false);
  const [fullscreenSupported] = useState<boolean>(() => detectFullscreenSupport());
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');
  const exploreScopeRef = useRef<RelationScope | null>(null);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const drawerTriggerRef = useRef<HTMLButtonElement | null>(null);
  const searchTriggerRef = useRef<HTMLButtonElement | null>(null);
  const sheetToggleRef = useRef<HTMLButtonElement | null>(null);
  const sheetBodyRef = useRef<HTMLDivElement | null>(null);
  const drawerCloseRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia(DESKTOP_MEDIA_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      const mobile = !event.matches;
      setIsMobile(mobile);
      if (!mobile) {
        setDrawerOpen(false);
      }
    };
    mq.addEventListener('change', handleChange);
    return () => {
      mq.removeEventListener('change', handleChange);
    };
  }, []);

  useEffect(() => {
    if (!fullscreenSupported) return;
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
    };
  }, [fullscreenSupported]);

  // Keep mobile drawer and bottom sheet strictly mutually exclusive.
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);

  // The button that opened the drawer: Systems, or Search, which starts in the search box.
  const drawerOpenerRef = useRef<'systems' | 'search'>('systems');

  const openSearch = useCallback(() => {
    drawerOpenerRef.current = 'search';
    setSheetOpen(false);
    setDrawerOpen(true);
  }, []);

  const toggleDrawer = useCallback(() => {
    drawerOpenerRef.current = 'systems';
    setDrawerOpen((open) => {
      if (open) {
        return false;
      }
      setSheetOpen(false);
      return true;
    });
  }, []);

  const toggleSheet = useCallback(() => {
    setSheetOpen((open) => {
      if (open) {
        return false;
      }
      setDrawerOpen(false);
      return true;
    });
  }, []);

  // Every way of closing the drawer makes the focused control inert, so hand focus on: to the
  // details sheet if a selection opened it, otherwise back to the button that opened the drawer.
  const drawerWasOpenRef = useRef(false);
  useEffect(() => {
    if (drawerOpen) {
      if (drawerOpenerRef.current === 'search') {
        document.getElementById(MOBILE_SEARCH_ID)?.focus();
      } else {
        drawerCloseRef.current?.focus();
      }
    } else if (drawerWasOpenRef.current) {
      const opener = drawerOpenerRef.current === 'search' ? searchTriggerRef : drawerTriggerRef;
      (sheetOpen ? sheetToggleRef : opener).current?.focus();
    }
    drawerWasOpenRef.current = drawerOpen;
  }, [drawerOpen, sheetOpen]);

  useEffect(() => {
    if (!drawerOpen && !sheetOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (drawerOpen) {
        closeDrawer();
      } else if (sheetOpen) {
        setSheetOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [drawerOpen, sheetOpen, closeDrawer]);

  // Announce selection & region changes in the polite live region; auto-open mobile bottom sheet.
  const prevSelectionRef = useRef<Id | null>(null);
  const prevRegionRef = useRef<Id | null>(null);

  useEffect(() => {
    if (selectedId !== prevSelectionRef.current) {
      prevSelectionRef.current = selectedId;
      if (studyMode !== 'explore') return;
      if (selectedId !== null) {
        updateProgress((p) => markStudied(p, selectedId, new Date().toISOString()));
        const structure = bundle.index.structuresById.get(selectedId);
        const concept = structure ? bundle.index.conceptsById.get(structure.conceptId) : undefined;
        const name = concept?.name.value ?? selectedId;
        const sideText =
          structure && (structure.side === 'left' || structure.side === 'right')
            ? `, ${structure.side}`
            : '';
        setLiveAnnouncement(`Selected: ${name}${sideText}`);
        if (isMobile) {
          setDrawerOpen(false);
          setSheetOpen(true);
        }
      } else {
        setLiveAnnouncement('Selection cleared');
      }
    }
  }, [selectedId, bundle.index, isMobile, studyMode, updateProgress]);

  useEffect(() => {
    if (regionId !== prevRegionRef.current) {
      prevRegionRef.current = regionId;
      if (regionId !== null) {
        const region = bundle.index.regions.regionsById.get(regionId);
        if (region) {
          setLiveAnnouncement(`Selected region: ${region.label}`);
        }
        if (isMobile) {
          setDrawerOpen(false);
          setSheetOpen(true);
        }
      } else {
        setLiveAnnouncement('Region filter cleared');
      }
    }
  }, [regionId, bundle.index, isMobile]);

  // Reset the mobile sheet's scroll position when the selection, region or study mode changes,
  // so a previously scrolled sheet doesn't hide the heading of the new content.
  useEffect(() => {
    if (sheetBodyRef.current) {
      sheetBodyRef.current.scrollTop = 0;
    }
  }, [selectedId, regionId, studyMode]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ViewportTheme = prev === 'dark' ? 'light' : 'dark';
      document.documentElement.setAttribute('data-theme', next);
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore storage errors in restricted browsing contexts.
      }
      return next;
    });
  }, []);

  const handleCameraPreset = useCallback((preset: CameraViewPreset) => {
    setCameraCommand((prev) => ({ preset, nonce: (prev?.nonce ?? 0) + 1 }));
  }, []);

  const handleToggleFullscreen = useCallback(() => {
    if (!fullscreenSupported) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else if (shellRef.current?.requestFullscreen) {
      void shellRef.current.requestFullscreen().catch(() => {});
    }
  }, [fullscreenSupported]);

  const handleSelectStructure = useCallback(
    (structureId: Id | null) => {
      store.getState().select(structureId);
      if (structureId !== null && isMobile) {
        setDrawerOpen(false);
        setSheetOpen(true);
      }
    },
    [store, isMobile],
  );

  const handleSelectRegion = useCallback(
    (nextRegionId: Id | null) => {
      store.getState().setRegion(nextRegionId);
      if (nextRegionId !== null && regionPickMode) {
        setRegionPickMode(false);
      }
      if (nextRegionId !== null && isMobile) {
        setDrawerOpen(false);
        setSheetOpen(true);
      }
    },
    [store, regionPickMode, isMobile],
  );

  const handleToggleSystem = useCallback(
    (systemId: Id) => {
      store.getState().toggleSystem(systemId);
    },
    [store],
  );

  const handleSetRelationScope = useCallback(
    (scope: RelationScope) => {
      store.getState().setRelationScope(scope);
    },
    [store],
  );

  const handleSetRelationDepth = useCallback(
    (depth: number) => {
      store.getState().setRelationDepth(depth);
    },
    [store],
  );

  const handleHideSelected = useCallback(() => {
    const current = store.getState().selectedId;
    if (current !== null) {
      store.getState().hide(current);
      setLiveAnnouncement('Hidden selected structure');
    }
  }, [store]);

  const handleIsolateSelected = useCallback(() => {
    const current = store.getState().selectedId;
    if (current !== null) {
      store.getState().isolate(undefined, { includeRelated: false });
      setLiveAnnouncement('Isolated selected structure');
    }
  }, [store]);

  const handleRestoreAll = useCallback(() => {
    store.getState().restore();
    setLiveAnnouncement('Restored all hidden and isolated structures');
  }, [store]);

  const handleChangeStudyMode = useCallback(
    (next: StudyMode) => {
      if (next === studyMode) return;
      if (studyMode === 'explore') {
        exploreScopeRef.current = store.getState().relationScope;
      } else if (next === 'explore' && exploreScopeRef.current !== null) {
        store.getState().setRelationScope(exploreScopeRef.current);
      }
      setStudyMode(next);
      setLiveAnnouncement(`${STUDY_MODES.find((m) => m.id === next)?.label ?? next} mode`);
      if (next !== 'explore' && isMobile) {
        setDrawerOpen(false);
        setSheetOpen(true);
      }
    },
    [store, isMobile, studyMode],
  );

  // Phone header: one tap to the study modes. Starts a quiz, or brings back the mode in progress.
  const handleOpenStudy = useCallback(() => {
    if (studyMode === 'explore') {
      handleChangeStudyMode('quiz');
    } else {
      setDrawerOpen(false);
      setSheetOpen(true);
    }
  }, [handleChangeStudyMode, studyMode]);

  const handleStudyFocus = useCallback(
    (focus: StudyFocus) => {
      const state = store.getState();
      state.setRelationScope(focus.reveal ? 'direct' : 'selected');
      if (state.selectedId !== focus.subjectId) state.select(focus.subjectId);
    },
    [store],
  );

  const handleShowInAtlas = useCallback(
    (structureId: Id) => {
      if (studyMode === 'explore') {
        handleSelectStructure(structureId);
        return;
      }
      pendingSelectRef.current = structureId;
      handleChangeStudyMode('explore');
    },
    [handleChangeStudyMode, handleSelectStructure, studyMode],
  );

  // The question or card owns the 3D selection during a study session, so ignore model clicks.
  const handleViewportSelect = useCallback(
    (structureId: Id | null) => {
      if (studyMode === 'explore') handleSelectStructure(structureId);
    },
    [handleSelectStructure, studyMode],
  );

  const handleToggleBookmark = useCallback(
    (structureId: Id) => updateProgress((p) => toggleBookmark(p, structureId)),
    [updateProgress],
  );
  const hasBookmark = useCallback((structureId: Id) => progressHasBookmark(progress, structureId), [progress]);

  // Structures a study session covers: the selected region (or whole atlas) within the active systems.
  const studyScopeIds = useMemo(() => {
    const candidates = regionId !== null ? [...bundle.index.regions.getExpandedMembers(regionId)] : bundle.index.structures.map((s) => s.id);
    return candidates.filter((id) => {
      const structure = bundle.index.structuresById.get(id);
      return structure !== undefined && structureMatchesActiveSystems(structure, activeSystemIds, bundle.index.systemsById);
    });
  }, [regionId, activeSystemIds, bundle.index]);
  const studyScopeLabel = regionId !== null ? (bundle.index.regions.regionsById.get(regionId)?.label ?? 'this region') : 'the whole atlas';

  // Summary text for the collapsed mobile bottom-sheet bar.
  const sheetSummary = useMemo(() => {
    if (studyMode !== 'explore') return studyScopeLabel;
    if (selectedId !== null) {
      const structure = bundle.index.structuresById.get(selectedId);
      const concept = structure ? bundle.index.conceptsById.get(structure.conceptId) : undefined;
      if (concept) {
        return structure && (structure.side === 'left' || structure.side === 'right')
          ? `${concept.name.value} (${structure.side})`
          : concept.name.value;
      }
    }
    if (regionId !== null) {
      const region = bundle.index.regions.regionsById.get(regionId);
      if (region) return region.label;
    }
    return 'Select a structure or region';
  }, [selectedId, regionId, bundle.index, studyMode, studyScopeLabel]);

  const homeHref = assetUrl('');
  const browseHref = assetUrl('browse');
  const aboutHref = assetUrl('about');
  const creditsHref = assetUrl('credits');
  const logoHref = assetUrl('favicon.svg');

  return (
    <div ref={shellRef} className="atlas-shell">
      {/* Polite live region rendered empty at mount for screen reader announcements */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <header className="atlas-toolbar" role="banner">
        <div className="toolbar-group">
          <button
            ref={drawerTriggerRef}
            type="button"
            className="toolbar-btn mobile-only"
            aria-expanded={drawerOpen}
            aria-controls="atlas-nav-drawer"
            onClick={toggleDrawer}
          >
            <svg
              className="toolbar-btn-icon"
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M2.5 4H13.5M2.5 8H13.5M2.5 12H13.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
            <span>Systems</span>
          </button>

          {/* Loading the home page clears the region, selection, systems and camera at once. */}
          <a className="toolbar-brand" href={homeHref}>
            <img
              className="toolbar-logo"
              src={logoHref}
              alt=""
              width="20"
              height="20"
            />
            <h1 className="toolbar-title">3D Body</h1>
          </a>
        </div>

        <div className="toolbar-group toolbar-group--center desktop-only">
          <SearchCombobox
            index={bundle.index}
            inputId="atlas-search-input"
            onSelectStructure={handleShowInAtlas}
          />
        </div>

        <div className="toolbar-group">
          <WhatsNewMenu onShowRegion={handleSelectRegion} />

          <div className="toolbar-group toolbar-views desktop-only" role="group" aria-label="Camera views">
            {VIEW_PRESETS.map((item) => (
              <button
                key={item.preset}
                type="button"
                className="toolbar-btn toolbar-btn--compact"
                aria-label={item.ariaLabel}
                onClick={() => handleCameraPreset(item.preset)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            ref={searchTriggerRef}
            type="button"
            className="toolbar-btn mobile-only"
            aria-label="Search structures"
            onClick={openSearch}
          >
            <svg
              className="toolbar-btn-icon"
              width="15"
              height="15"
              viewBox="0 0 16 16"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10ZM10.6 10.6 14 14"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
          <button type="button" className="toolbar-btn mobile-only" onClick={handleOpenStudy}>
            Study
          </button>

          <button
            type="button"
            className="toolbar-btn mobile-only"
            onClick={() => handleCameraPreset('reset')}
            aria-label="Reset 3D camera view"
          >
            Reset
          </button>

          <span className="toolbar-divider desktop-only" aria-hidden="true" />

          <div className="toolbar-group desktop-only" role="group" aria-label="Viewport modes">
            <button
              type="button"
              className={showLabels ? 'toolbar-btn toolbar-btn--active' : 'toolbar-btn'}
              aria-pressed={showLabels}
              onClick={() => setShowLabels((v) => !v)}
            >
              Labels
            </button>
            <button
              type="button"
              className={regionPickMode ? 'toolbar-btn toolbar-btn--active' : 'toolbar-btn'}
              aria-pressed={regionPickMode}
              onClick={() => setRegionPickMode((v) => !v)}
            >
              Pick region
            </button>
            {fullscreenSupported ? (
              <button
                type="button"
                className={isFullscreen ? 'toolbar-btn toolbar-btn--active' : 'toolbar-btn'}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                onClick={handleToggleFullscreen}
              >
                {isFullscreen ? 'Exit full' : 'Fullscreen'}
              </button>
            ) : null}
          </div>

          <span className="toolbar-divider desktop-only" aria-hidden="true" />

          <nav className="toolbar-links" aria-label="Atlas pages">
            <a className="toolbar-link desktop-only" href={browseHref}>
              Browse
            </a>
            <a className="toolbar-link desktop-only" href={aboutHref}>
              About
            </a>
            <a className="toolbar-link desktop-only" href={creditsHref}>
              Credits
            </a>
          </nav>

          <span className="toolbar-divider desktop-only" aria-hidden="true" />

          <button
            type="button"
            className="toolbar-btn"
            onClick={handleToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {theme === 'dark' ? 'Light' : 'Dark'}
          </button>
        </div>
      </header>

      <div className="atlas-workspace">
        {isMobile && drawerOpen ? (
          <div
            className="drawer-backdrop"
            aria-hidden="true"
            onClick={closeDrawer}
          />
        ) : null}

        <aside
          id="atlas-nav-drawer"
          className={
            isMobile && drawerOpen
              ? 'atlas-sidebar atlas-sidebar--left is-open'
              : 'atlas-sidebar atlas-sidebar--left'
          }
          aria-label="Atlas navigation"
          aria-hidden={isMobile && !drawerOpen ? true : undefined}
          inert={isMobile && !drawerOpen ? true : undefined}
          role={isMobile && drawerOpen ? 'dialog' : undefined}
        >
          {isMobile ? (
            <>
              <div className="drawer-header">
                <span className="drawer-header-title">Atlas navigation</span>
                <button
                  ref={drawerCloseRef}
                  type="button"
                  className="toolbar-btn"
                  onClick={closeDrawer}
                  aria-label="Close atlas navigation"
                >
                  Close
                </button>
              </div>
              <div className="sidebar-section">
                <SearchCombobox
                  index={bundle.index}
                  inputId={MOBILE_SEARCH_ID}
                  onSelectStructure={handleShowInAtlas}
                />
                <div className="mobile-drawer-modes" role="group" aria-label="Viewport controls">
                  <button
                    type="button"
                    className={showLabels ? 'tool-btn tool-btn--active' : 'tool-btn'}
                    aria-pressed={showLabels}
                    onClick={() => setShowLabels((v) => !v)}
                  >
                    Labels
                  </button>
                  <button
                    type="button"
                    className={regionPickMode ? 'tool-btn tool-btn--active' : 'tool-btn'}
                    aria-pressed={regionPickMode}
                    onClick={() => {
                      setRegionPickMode((v) => !v);
                      setDrawerOpen(false);
                    }}
                  >
                    Pick region
                  </button>
                </div>
                <div className="mobile-drawer-views" role="group" aria-label="Camera views">
                  {VIEW_PRESETS.map((item) => (
                    <button
                      key={item.preset}
                      type="button"
                      className="tool-btn"
                      aria-label={item.ariaLabel}
                      onClick={() => {
                        handleCameraPreset(item.preset);
                        setDrawerOpen(false);
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                <details className="whats-new-drawer">
                  <summary>What's new</summary>
                  <WhatsNewList onShowRegion={handleSelectRegion} />
                </details>
              </div>
            </>
          ) : null}

          <LeftSidebar
            index={bundle.index}
            state={atlasState}
            contextOpacity={contextOpacity}
            showSkeletonContext={showSkeletonContext}
            onToggleSystem={handleToggleSystem}
            onSelectRegion={handleSelectRegion}
            onSetRelationScope={handleSetRelationScope}
            onSetRelationDepth={handleSetRelationDepth}
            onSetContextOpacity={setContextOpacity}
            onToggleSkeletonContext={setShowSkeletonContext}
            onHideSelected={handleHideSelected}
            onIsolateSelected={handleIsolateSelected}
            onRestoreAll={handleRestoreAll}
          />

          <StudyLists
            index={bundle.index}
            progress={progress}
            scopeIds={studyScopeIds}
            onSelect={handleShowInAtlas}
            onReset={() => updateProgress(() => emptyProgress())}
          />

          <footer className="sidebar-footer">
            <span>Educational study aid — not for clinical use</span>
            <div className="sidebar-footer-links mobile-only">
              <a href={browseHref}>Browse</a>
              <a href={aboutHref}>About</a>
              <a href={creditsHref}>Credits</a>
            </div>
          </footer>
        </aside>

        <main
          id="main-content"
          className="atlas-viewport-slot"
          inert={isMobile && drawerOpen ? true : undefined}
        >
          <Viewport
            index={bundle.index}
            atlasState={atlasState}
            regionProxies={bundle.regionProxies}
            theme={theme}
            cameraCommand={cameraCommand}
            isMobile={isMobile}
            bottomSheetOpen={isMobile && sheetOpen}
            bottomSheetFraction={studyMode === 'explore' ? 0.44 : 0.56}
            contextOpacity={contextOpacity}
            focusOnly={studyMode === 'identify'}
            showSkeletonContext={showSkeletonContext}
            showLabels={showLabels && studyMode !== 'identify'}
            regionPickMode={regionPickMode}
            onSelectStructure={handleViewportSelect}
            onSelectRegion={handleSelectRegion}
          />
        </main>

        <aside className="atlas-sidebar atlas-sidebar--right" aria-label="Structure details">
          <div className="details-header">
            <h2 className="sr-only">Details and study</h2>
            <StudyModeTabs mode={studyMode} onChange={handleChangeStudyMode} idPrefix="desktop" />
          </div>
          {studyMode === 'explore' ? (
            <DetailsPanel
              index={bundle.index}
              state={atlasState}
              idPrefix="desktop"
              onSelectStructure={(id) => handleSelectStructure(id)}
              onClearRegion={() => handleSelectRegion(null)}
              isBookmarked={hasBookmark}
              onToggleBookmark={handleToggleBookmark}
            />
          ) : !isMobile ? (
            <StudyPanel
              mode={studyMode}
              index={bundle.index}
              scopeIds={studyScopeIds}
              scopeLabel={studyScopeLabel}
              progress={progress}
              onProgress={updateProgress}
              onFocus={handleStudyFocus}
              onShowInAtlas={handleShowInAtlas}
            />
          ) : null}
        </aside>

        <section
          className={
            sheetOpen ? 'atlas-bottom-sheet is-open' : 'atlas-bottom-sheet'
          }
          aria-label="Structure details"
          aria-hidden={isMobile && drawerOpen ? true : undefined}
          inert={isMobile && drawerOpen ? true : undefined}
        >
          <button
            ref={sheetToggleRef}
            type="button"
            className="sheet-toggle"
            aria-expanded={sheetOpen}
            aria-controls="atlas-details-sheet-body"
            onClick={toggleSheet}
          >
            <span className="sheet-toggle-text">
              <span className="sheet-toggle-label">{studyMode === 'explore' ? 'Details' : STUDY_MODES.find((m) => m.id === studyMode)?.label}</span>
              <span className="sheet-toggle-summary">{sheetSummary}</span>
            </span>
            <span className="sheet-toggle-chevron" aria-hidden="true">
              {sheetOpen ? 'Hide' : 'Show'}
            </span>
          </button>
          <div
            ref={sheetBodyRef}
            id="atlas-details-sheet-body"
            className={studyMode === 'explore' ? 'sheet-body' : 'sheet-body sheet-body--study'}
            hidden={!sheetOpen}
          >
            <h2 className="sr-only">Details and study</h2>
            <StudyModeTabs mode={studyMode} onChange={handleChangeStudyMode} idPrefix="mobile" />
            {studyMode === 'explore' ? (
            <DetailsPanel
              index={bundle.index}
              state={atlasState}
              idPrefix="mobile"
              onSelectStructure={(id) => handleSelectStructure(id)}
              onClearRegion={() => handleSelectRegion(null)}
              isBookmarked={hasBookmark}
              onToggleBookmark={handleToggleBookmark}
            />
          ) : isMobile ? (
            <StudyPanel
              mode={studyMode}
              index={bundle.index}
              scopeIds={studyScopeIds}
              scopeLabel={studyScopeLabel}
              progress={progress}
              onProgress={updateProgress}
              onFocus={handleStudyFocus}
              onShowInAtlas={handleShowInAtlas}
            />
          ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}

function safeLocalStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}
