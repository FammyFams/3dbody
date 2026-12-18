import { useCallback, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  searchStructures,
  type AtlasIndex,
  type Id,
  type SearchResult,
  type Side,
} from '@/lib/anatomy/index';

export interface SearchComboboxProps {
  readonly index: AtlasIndex;
  readonly inputId?: string;
  readonly onSelectStructure: (structureId: Id) => void;
}

const MAX_RESULTS = 12;

function formatSideLabel(side: Side): string {
  switch (side) {
    case 'left':
      return 'Left';
    case 'right':
      return 'Right';
    case 'midline':
      return 'Midline';
    case 'unpaired':
      return 'Unpaired';
  }
}

function getPrimarySystemLabel(structureId: Id, index: AtlasIndex): string {
  const structure = index.structuresById.get(structureId);
  if (!structure) return '';
  for (const sysId of structure.systems) {
    const def = index.systemsById.get(sysId);
    if (def) return def.label;
  }
  return '';
}

export function SearchCombobox({
  index,
  inputId,
  onSelectStructure,
}: SearchComboboxProps) {
  const generatedId = useId();
  const resolvedInputId = inputId ?? `atlas-search-${generatedId}`;
  const listboxId = `${resolvedInputId}-listbox`;

  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const hasData = index.structures.length > 0;

  const results = useMemo<readonly SearchResult[]>(() => {
    if (query.trim().length === 0) return [];
    return searchStructures(index.searchIndex, query, { limit: MAX_RESULTS });
  }, [index.searchIndex, query]);

  // Reset active highlight whenever result count changes.
  useEffect(() => {
    if (results.length === 0) {
      setActiveIndex(-1);
    } else if (activeIndex >= results.length) {
      setActiveIndex(0);
    }
  }, [results.length, activeIndex]);

  // Close popup when clicking outside.
  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [open]);

  const commitSelection = useCallback(
    (result: SearchResult) => {
      const structure = index.structuresById.get(result.structureId);
      const concept = structure ? index.conceptsById.get(structure.conceptId) : undefined;
      const displayName = concept?.name.value ?? result.structureId;

      onSelectStructure(result.structureId);
      setQuery(displayName);
      setOpen(false);
      setActiveIndex(-1);
    },
    [index, onSelectStructure],
  );

  const showPopup = open && query.trim().length > 0;
  const activeResult = activeIndex >= 0 ? results[activeIndex] : undefined;
  const activeDescendantId =
    showPopup && activeResult ? `${listboxId}-opt-${activeResult.structureId}` : undefined;

  // Keep the keyboard highlight visible: the list is shorter than a full set of results.
  useEffect(() => {
    if (activeDescendantId === undefined) return;
    document.getElementById(activeDescendantId)?.scrollIntoView({ block: 'nearest' });
  }, [activeDescendantId]);

  let resultStatus = '';
  if (showPopup) {
    if (results.length === 0) resultStatus = 'No matching structures';
    else if (results.length === MAX_RESULTS) resultStatus = `Showing the first ${MAX_RESULTS} results`;
    else resultStatus = results.length === 1 ? '1 result' : `${results.length} results`;
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open && query.trim().length > 0) {
        setOpen(true);
      }
      if (results.length > 0) {
        setActiveIndex((prev) => (prev + 1) % results.length);
      }
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open && query.trim().length > 0) {
        setOpen(true);
      }
      if (results.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
      }
      return;
    }

    if (event.key === 'Home' && showPopup && results.length > 0) {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }

    if (event.key === 'End' && showPopup && results.length > 0) {
      event.preventDefault();
      setActiveIndex(results.length - 1);
      return;
    }

    if (event.key === 'Enter' && showPopup) {
      if (activeResult) {
        event.preventDefault();
        commitSelection(activeResult);
      } else if (results.length === 1 && results[0]) {
        event.preventDefault();
        commitSelection(results[0]);
      }
      return;
    }

    if (event.key === 'Escape') {
      if (open) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        setActiveIndex(-1);
      } else if (query.length > 0) {
        event.preventDefault();
        event.stopPropagation();
        setQuery('');
      }
    }
  };

  return (
    <div ref={containerRef} className="search-combobox" role="search">
      <label htmlFor={resolvedInputId} className="sr-only">
        Search anatomical structures
      </label>
      <input
        ref={inputRef}
        id={resolvedInputId}
        type="text"
        role="combobox"
        className="toolbar-search-input"
        value={query}
        placeholder={hasData ? 'Search structures (name, Latin, side)…' : 'Search structures…'}
        autoComplete="off"
        spellCheck={false}
        aria-autocomplete="list"
        aria-expanded={showPopup}
        aria-controls={showPopup ? listboxId : undefined}
        aria-activedescendant={activeDescendantId}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
          setActiveIndex(-1);
        }}
        onFocus={() => {
          if (query.trim().length > 0) {
            setOpen(true);
          }
        }}
        onKeyDown={handleKeyDown}
      />
      <div className="sr-only" role="status">
        {resultStatus}
      </div>

      {showPopup ? (
        <ul
          id={listboxId}
          role="listbox"
          className="search-listbox"
          aria-label="Matching anatomical structures"
        >
          {results.length === 0 ? (
            <li role="presentation" className="search-empty">
              {hasData
                ? `No structures matching "${query.trim()}".`
                : 'No anatomical structures are indexed yet.'}
            </li>
          ) : (
            results.map((result, idx) => {
              const structure = index.structuresById.get(result.structureId);
              const concept = structure ? index.conceptsById.get(structure.conceptId) : undefined;
              const name = concept?.name.value ?? result.structureId;
              const sideLabel = structure ? formatSideLabel(structure.side) : '';
              const systemLabel = getPrimarySystemLabel(result.structureId, index);
              const isSelected = idx === activeIndex;
              const optionId = `${listboxId}-opt-${result.structureId}`;

              return (
                <li
                  key={result.structureId}
                  id={optionId}
                  role="option"
                  aria-selected={isSelected}
                  className={
                    isSelected ? 'search-option search-option--active' : 'search-option'
                  }
                  onMouseEnter={() => setActiveIndex(idx)}
                  onMouseDown={(e) => {
                    // Prevent input blur before click completes.
                    e.preventDefault();
                    commitSelection(result);
                  }}
                >
                  <span className="search-option-name">{name}</span>
                  <span className="search-option-meta">
                    {[
                      sideLabel,
                      systemLabel,
                      structure?.geometry === 'text_only' ? 'Text only' : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </li>
              );
            })
          )}
        </ul>
      ) : null}
    </div>
  );
}
