import { useCallback, useEffect, useRef, useState } from 'react';
import { Viewport, type ViewportTheme } from '@/viewer/Viewport';
import { assetUrl } from '@/lib/paths';
import './AtlasApp.css';

const DESKTOP_MEDIA_QUERY = '(min-width: 1024px)';
const THEME_STORAGE_KEY = '3dbody-theme';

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

function getInitialIsMobile(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return !window.matchMedia(DESKTOP_MEDIA_QUERY).matches;
}

export function AtlasApp() {
  const [theme, setTheme] = useState<ViewportTheme>(() => getInitialTheme());
  const [isMobile, setIsMobile] = useState<boolean>(() => getInitialIsMobile());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);

  const drawerTriggerRef = useRef<HTMLButtonElement | null>(null);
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

  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
    drawerTriggerRef.current?.focus();
  }, []);

  useEffect(() => {
    if (drawerOpen) {
      drawerCloseRef.current?.focus();
    }
  }, [drawerOpen]);

  useEffect(() => {
    if (!drawerOpen && !sheetOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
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

  const handleResetView = useCallback(() => {
    setResetSignal((count) => count + 1);
  }, []);

  const aboutHref = assetUrl('about');
  const creditsHref = assetUrl('credits');
  const logoHref = assetUrl('favicon.svg');

  return (
    <div className="atlas-shell">
      <header className="atlas-toolbar" role="banner">
        <div className="toolbar-group">
          <button
            ref={drawerTriggerRef}
            type="button"
            className="toolbar-btn mobile-only"
            aria-expanded={drawerOpen}
            aria-controls="atlas-nav-drawer"
            onClick={() => setDrawerOpen((open) => !open)}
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

          <div className="toolbar-brand">
            <img
              className="toolbar-logo"
              src={logoHref}
              alt=""
              width="20"
              height="20"
            />
            <h1 className="toolbar-title">3D Body</h1>
          </div>
        </div>

        <div className="toolbar-group toolbar-group--center desktop-only">
          <div className="toolbar-search-slot" role="search">
            <label htmlFor="atlas-search-input" className="sr-only">
              Search anatomical structures
            </label>
            <input
              id="atlas-search-input"
              type="search"
              className="toolbar-search-input"
              placeholder="Search structures (loading data…)"
              disabled
            />
          </div>
        </div>

        <div className="toolbar-group">
          <div className="toolbar-group" role="group" aria-label="View controls">
            <button
              type="button"
              className="toolbar-btn"
              onClick={handleResetView}
              aria-label="Reset 3D camera view"
            >
              <span className="desktop-only">Reset view</span>
              <span className="mobile-only">Reset</span>
            </button>
          </div>

          <span className="toolbar-divider desktop-only" aria-hidden="true" />

          <nav className="toolbar-links" aria-label="Atlas pages">
            <a className="toolbar-link desktop-only" href={aboutHref}>
              About
            </a>
            <a className="toolbar-link" href={creditsHref}>
              Credits
            </a>
          </nav>

          <span className="toolbar-divider" aria-hidden="true" />

          <button
            type="button"
            className="toolbar-btn"
            onClick={handleToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
            aria-pressed={theme === 'dark'}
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
          aria-modal={isMobile && drawerOpen ? true : undefined}
        >
          {isMobile ? (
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
          ) : null}

          <section className="sidebar-section" aria-labelledby="nav-systems-heading">
            <h2 id="nav-systems-heading" className="sidebar-section-heading">
              Systems
            </h2>
            <p className="sidebar-status">Loading data…</p>
          </section>

          <section className="sidebar-section" aria-labelledby="nav-regions-heading">
            <h2 id="nav-regions-heading" className="sidebar-section-heading">
              Regions
            </h2>
            <p className="sidebar-status">Loading data…</p>
          </section>

          <section className="sidebar-section" aria-labelledby="nav-tools-heading">
            <h2 id="nav-tools-heading" className="sidebar-section-heading">
              Tools
            </h2>
            <p className="sidebar-status">Loading data…</p>
          </section>

          <footer className="sidebar-footer">
            <span>Educational study aid — not for clinical use</span>
            <div className="sidebar-footer-links mobile-only">
              <a href={aboutHref}>About</a>
              <a href={creditsHref}>Credits</a>
            </div>
          </footer>
        </aside>

        <main id="main-content" className="atlas-viewport-slot">
          <Viewport theme={theme} resetSignal={resetSignal} isMobile={isMobile} />
        </main>

        <aside className="atlas-sidebar atlas-sidebar--right" aria-label="Structure details">
          <div className="details-header">
            <h2>Details</h2>
          </div>
          <div className="details-empty">
            <p className="details-empty-title">Select a structure or region</p>
            <p className="details-empty-body">
              Once anatomy models are loaded, click a structure in the 3D viewport to inspect its
              terminology, system membership, and study notes.
            </p>
          </div>
        </aside>

        <section className="atlas-bottom-sheet" aria-label="Structure details">
          <button
            type="button"
            className="sheet-toggle"
            aria-expanded={sheetOpen}
            aria-controls="atlas-details-sheet-body"
            onClick={() => setSheetOpen((open) => !open)}
          >
            <span>
              <span className="sheet-toggle-label">Details</span>
              <span className="sheet-toggle-summary">Select a structure or region</span>
            </span>
            <span className="sheet-toggle-chevron" aria-hidden="true">
              {sheetOpen ? 'Hide' : 'Show'}
            </span>
          </button>
          <div
            id="atlas-details-sheet-body"
            className="sheet-body"
            hidden={!sheetOpen}
          >
            <div className="details-empty">
              <p className="details-empty-title">Select a structure or region</p>
              <p className="details-empty-body">
                Once anatomy models are loaded, tap a structure in the 3D viewport to inspect its
                terminology, system membership, and study notes.
              </p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
