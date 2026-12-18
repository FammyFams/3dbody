import { useEffect, useRef, useState } from 'react';
import { WHATS_NEW } from '@/data/whatsNew';
import type { Id } from '@/lib/anatomy/index';

const PANEL_ID = 'atlas-whats-new';

interface WhatsNewProps {
  readonly onShowRegion: (regionId: Id) => void;
}

function formatDate(date: string): string {
  // Dates are plain days, so format in UTC to keep the same day in every time zone.
  return new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`));
}

export function WhatsNewList({ onShowRegion }: WhatsNewProps) {
  return (
    <ul className="whats-new-list">
      {WHATS_NEW.map(({ id, date, title, text, regionId }) => (
        <li key={id} className="whats-new-item">
          <div className="whats-new-item-head">
            <span className="whats-new-title">{title}</span>
            <time className="whats-new-date" dateTime={date}>
              {formatDate(date)}
            </time>
          </div>
          <p className="whats-new-text">{text}</p>
          {regionId !== undefined ? (
            <button
              type="button"
              className="tool-btn"
              aria-label={`Show: ${title}`}
              onClick={() => onShowRegion(regionId)}
            >
              Show
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Toolbar button that opens a short list of recent additions. */
export function WhatsNewMenu({ onShowRegion }: WhatsNewProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return undefined;
    const closeIfOutside = (event: Event) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    };
    // Capture phase: the 3D view handles its own pointer events.
    document.addEventListener('pointerdown', closeIfOutside, true);
    document.addEventListener('focusin', closeIfOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeIfOutside, true);
      document.removeEventListener('focusin', closeIfOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="whats-new desktop-only">
      <button
        ref={buttonRef}
        type="button"
        className={open ? 'toolbar-btn toolbar-btn--compact toolbar-btn--active' : 'toolbar-btn toolbar-btn--compact'}
        aria-expanded={open}
        aria-controls={PANEL_ID}
        onClick={() => setOpen((v) => !v)}
      >
        What's new
      </button>
      <div id={PANEL_ID} className="whats-new-panel" role="region" aria-label="What's new" hidden={!open}>
        <WhatsNewList
          onShowRegion={(regionId) => {
            setOpen(false);
            buttonRef.current?.focus();
            onShowRegion(regionId);
          }}
        />
      </div>
    </div>
  );
}
