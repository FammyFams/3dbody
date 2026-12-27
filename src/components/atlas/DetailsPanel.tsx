import { useMemo } from 'react';
import {
  describePath,
  formatNodeLabel,
  formatVerificationLabel,
  IDENTITY_ONLY_NOTE,
  IDENTITY_ONLY_REVIEW_LABEL,
  getStructureDetails,
  ReferenceCollector,
  structureMatchesActiveSystems,
  type AtlasIndex,
  type Details,
  type DetailLink,
  type Id,
  type Links,
  type Prose,
  type Side,
  type SourceRef,
} from '@/lib/anatomy/index';
import {
  getRelatedHits,
  isSelectedOutsideRegion,
  type AtlasState,
} from '@/state/atlas';

export interface DetailsPanelProps {
  readonly index: AtlasIndex;
  readonly state: AtlasState;
  readonly idPrefix: string;
  readonly onSelectStructure: (structureId: Id) => void;
  readonly onClearRegion?: () => void;
  /** Bookmark toggle for the selected structure (omitted when progress storage is unavailable). */
  readonly isBookmarked?: (structureId: Id) => boolean;
  readonly onToggleBookmark?: (structureId: Id) => void;
}

function formatSideText(side: Side): string {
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

interface LinkSectionSpec {
  readonly key: string;
  readonly heading: string;
  readonly links: Links;
  readonly showRelationLabel?: boolean;
}

function collectLinkSections(details: Details): readonly LinkSectionSpec[] {
  const sections: LinkSectionSpec[] = [];
  const pushIfPresent = (
    key: string,
    heading: string,
    links: Links | undefined,
    showRelationLabel = false,
  ) => {
    if (links && links.length > 0) {
      sections.push({ key, heading, links, showRelationLabel });
    }
  };

  switch (details.kind) {
    case 'nerve':
      pushIfPresent('origin', 'Origin', details.origin, true);
      pushIfPresent('branches', 'Branches', details.branches);
      pushIfPresent('motor', 'Innervates (motor)', details.motor);
      break;
    case 'artery':
      pushIfPresent('branches', 'Branches', details.branches);
      pushIfPresent('supplies', 'Supplies', details.supplies);
      break;
    case 'vein':
      pushIfPresent('drainsInto', 'Drains into', details.drainsInto);
      pushIfPresent('tributaries', 'Tributaries', details.tributaries);
      pushIfPresent('drains', 'Drains', details.drains);
      break;
    case 'muscle':
      pushIfPresent('origin', 'Origin', details.origin);
      pushIfPresent('insertion', 'Insertion', details.insertion);
      pushIfPresent('innervation', 'Innervated by', details.innervation);
      pushIfPresent('arterialSupply', 'Supplied by', details.arterialSupply);
      pushIfPresent('venousDrainage', 'Drained by', details.venousDrainage);
      break;
    case 'organ':
    case 'lymphatic':
      pushIfPresent('arterialSupply', 'Supplied by', details.arterialSupply);
      pushIfPresent('venousDrainage', 'Drained by', details.venousDrainage);
      pushIfPresent('innervation', 'Innervated by', details.innervation);
      break;
    case 'bone':
      pushIfPresent('articulations', 'Articulations', details.articulations);
      break;
    case 'tendon':
    case 'ligament':
      pushIfPresent('attachments', 'Attachments', details.attachments);
      break;
    default:
      break;
  }

  return sections;
}

interface ProseSectionSpec {
  readonly key: string;
  readonly heading: string;
  readonly prose: Prose;
}

function collectLeadingProseSections(details: Details): readonly ProseSectionSpec[] {
  const sections: ProseSectionSpec[] = [];
  if (details.summary) {
    sections.push({ key: 'summary', heading: 'Summary', prose: details.summary });
  }
  if (
    (details.kind === 'nerve' || details.kind === 'artery' || details.kind === 'vein') &&
    details.course
  ) {
    sections.push({ key: 'course', heading: 'Course', prose: details.course });
  }
  if (details.kind === 'nerve' && details.sensory) {
    sections.push({ key: 'sensory', heading: 'Sensory territory', prose: details.sensory });
  }
  if (details.kind === 'muscle' && details.action) {
    sections.push({ key: 'action', heading: 'Action', prose: details.action });
  }
  return sections;
}

function collectTrailingProseSections(details: Details): readonly ProseSectionSpec[] {
  const sections: ProseSectionSpec[] = [];
  if (details.clinical) {
    sections.push({ key: 'clinical', heading: 'Clinical significance', prose: details.clinical });
  }
  if (details.variations) {
    sections.push({ key: 'variations', heading: 'Variations', prose: details.variations });
  }
  return sections;
}

function CitationMarkers({
  numbers,
  idPrefix,
}: {
  readonly numbers: readonly number[];
  readonly idPrefix: string;
}) {
  if (numbers.length === 0) return null;
  return (
    <span className="citation-markers">
      {numbers.map((num) => (
        <a
          key={num}
          className="citation-link"
          href={`#${idPrefix}-ref-${num}`}
          aria-label={`Reference ${num}`}
        >
          [{num}]
        </a>
      ))}
    </span>
  );
}

export function DetailsPanel({
  index,
  state,
  idPrefix,
  onSelectStructure,
  onClearRegion,
  isBookmarked,
  onToggleBookmark,
}: DetailsPanelProps) {
  const selectedStructure =
    state.selectedId !== null ? index.structuresById.get(state.selectedId) : undefined;
  const selectedConcept = selectedStructure
    ? index.conceptsById.get(selectedStructure.conceptId)
    : undefined;
  const activeRegion =
    state.regionId !== null ? index.regions.regionsById.get(state.regionId) : undefined;

  const relatedResult = useMemo(() => getRelatedHits(state, index), [state, index]);

  // Structure details view
  if (selectedStructure && selectedConcept) {
    const details = getStructureDetails(selectedStructure.id, index);
    const collector = new ReferenceCollector(index.sourcesById);

    // Register citations in visual reading order so reference numbers ascend cleanly.
    const fmaCitations = selectedStructure.fma
      ? collector.addRefs(selectedStructure.fma.sources)
      : [];

    const leadingProseWithRefs = (details ? collectLeadingProseSections(details) : []).map(
      (sec) => ({
        ...sec,
        claims: sec.prose.map((claim) => ({
          value: claim.value,
          refs: collector.addRefs(claim.sources),
        })),
      }),
    );

    const linkSections = details ? collectLinkSections(details) : [];
    const linkSectionsWithRefs = linkSections.map((sec) => ({
      ...sec,
      items: sec.links.map((link: DetailLink) => {
        const rel = index.relationshipsById.get(link.edgeId);
        const refs = rel ? collector.addRefs(rel.sources) : [];
        return {
          link,
          label: formatNodeLabel(link.structureId, index),
          note: rel?.note,
          refs,
        };
      }),
    }));

    const relatedNonRoot = relatedResult.hits.filter((hit) => hit.depth > 0);
    const relatedItems = relatedNonRoot.map((hit) => {
      const stepRefs: SourceRef[] = [];
      for (const step of hit.path) {
        const rel = index.relationshipsById.get(step.edgeId);
        if (rel) {
          stepRefs.push(...rel.sources);
        }
      }
      const isStructure = index.structuresById.has(hit.id);
      const isHidden = state.hiddenIds.includes(hit.id);
      return {
        hit,
        isStructure,
        isHidden,
        label: formatNodeLabel(hit.id, index),
        explanation: describePath(hit, index),
        refs: collector.addRefs(stepRefs),
      };
    });

    const trailingProseWithRefs = (details ? collectTrailingProseSections(details) : []).map(
      (sec) => ({
        ...sec,
        claims: sec.prose.map((claim) => ({
          value: claim.value,
          refs: collector.addRefs(claim.sources),
        })),
      }),
    );

    // Ensure structure-level identification refs appear in References even when prose/links are empty
    collector.addRefs(selectedConcept.name.sources);
    collector.addRefs(selectedStructure.sources);

    const references = collector.getAll();
    const hasSourcedDetails =
      leadingProseWithRefs.length > 0 ||
      linkSectionsWithRefs.length > 0 ||
      relatedItems.length > 0 ||
      trailingProseWithRefs.length > 0;
    const outsideRegion = isSelectedOutsideRegion(state, index);

    const systemDefs = selectedStructure.systems
      .map((sysId) => index.systemsById.get(sysId))
      .filter((def): def is NonNullable<typeof def> => def !== undefined);

    return (
      <div className="details-content">
        <div className="details-identity">
          <div className="details-title-row">
            <h3 className="details-structure-name">{selectedConcept.name.value}</h3>
            <span className="details-side-tag">{formatSideText(selectedStructure.side)}</span>
            {onToggleBookmark ? (
              <button
                type="button"
                className={isBookmarked?.(selectedStructure.id) ? 'details-bookmark-btn is-active' : 'details-bookmark-btn'}
                aria-pressed={isBookmarked?.(selectedStructure.id) ?? false}
                onClick={() => onToggleBookmark(selectedStructure.id)}
              >
                {isBookmarked?.(selectedStructure.id) ? 'Bookmarked' : 'Bookmark'}
              </button>
            ) : null}
          </div>

          {selectedConcept.latinName ? (
            <p className="details-latin-name">{selectedConcept.latinName.value}</p>
          ) : null}

          <div className="details-meta-row">
            {systemDefs.map((sys) => (
              <span key={sys.id} className="details-system-badge">
                <span
                  className="system-swatch"
                  style={{ backgroundColor: `var(${sys.colorToken})` }}
                  aria-hidden="true"
                />
                <span>{sys.label}</span>
              </span>
            ))}
          </div>

          <dl className="details-facts-meta">
            <div className="details-fact-pair">
              <dt>Review</dt>
              <dd>
                {hasSourcedDetails
                  ? formatVerificationLabel(selectedStructure.verification)
                  : IDENTITY_ONLY_REVIEW_LABEL}
              </dd>
            </div>
            {selectedStructure.fma ? (
              <div className="details-fact-pair">
                <dt>FMA</dt>
                <dd>
                  <code>{selectedStructure.fma.value}</code>
                  <CitationMarkers numbers={fmaCitations} idPrefix={idPrefix} />
                </dd>
              </div>
            ) : null}
          </dl>

          {outsideRegion && activeRegion ? (
            <p className="details-notice" role="note">
              Outside current region ({activeRegion.label}).
            </p>
          ) : null}

          {selectedStructure.geometry === 'text_only' ? (
            <p className="details-notice" role="note">
              No 3D model available for this structure.
            </p>
          ) : null}
        </div>

        {!hasSourcedDetails ? (
          <section className="details-section">
            <p className="details-empty-body">
              {selectedStructure.geometry === 'text_only'
                ? 'No sourced information yet for this structure.'
                : IDENTITY_ONLY_NOTE}
            </p>
          </section>
        ) : (
          <>
            {leadingProseWithRefs.map((sec) => (
              <section key={sec.key} className="details-section">
                <h4 className="details-section-heading">{sec.heading}</h4>
                <ul className="details-prose-list">
                  {sec.claims.map((claim, i) => (
                    <li key={i} className="details-prose-item">
                      <span>{claim.value}</span>
                      <CitationMarkers numbers={claim.refs} idPrefix={idPrefix} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}

            {linkSectionsWithRefs.map((sec) => (
              <section key={sec.key} className="details-section">
                <h4 className="details-section-heading">{sec.heading}</h4>
                <ul className="details-link-list">
                  {sec.items.map(({ link, label, note, refs }) => (
                    <li key={link.edgeId} className="details-link-item">
                      {sec.showRelationLabel ? (
                        <span className="details-relation-prefix">{link.relationLabel}: </span>
                      ) : null}
                      <button
                        type="button"
                        className="details-structure-btn"
                        onClick={() => onSelectStructure(link.structureId)}
                      >
                        {label}
                      </button>
                      {note ? <span className="details-link-note"> ({note})</span> : null}
                      <CitationMarkers numbers={refs} idPrefix={idPrefix} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}

            {relatedItems.length > 0 ? (
              <section className="details-section">
                <h4 className="details-section-heading">
                  Related in current scope ({relatedItems.length})
                </h4>
                <ul className="details-related-list">
                  {relatedItems.map((item) => (
                    <li key={item.hit.id} className="details-related-item">
                      <div className="details-related-header">
                        {item.isStructure ? (
                          <button
                            type="button"
                            className="details-structure-btn"
                            onClick={() => onSelectStructure(item.hit.id)}
                          >
                            {item.label}
                          </button>
                        ) : (
                          <span className="details-related-region">{item.label}</span>
                        )}
                        <span className="details-depth-tag">Depth {item.hit.depth}</span>
                        {item.isHidden ? (
                          <span className="details-hidden-tag">Hidden (select to reveal)</span>
                        ) : null}
                      </div>
                      <p className="details-related-path">
                        {item.explanation}
                        <CitationMarkers numbers={item.refs} idPrefix={idPrefix} />
                      </p>
                    </li>
                  ))}
                </ul>
                {relatedResult.truncated ? (
                  <p className="sidebar-helper">
                    Additional related structures exist beyond the current depth or node limit.
                  </p>
                ) : null}
              </section>
            ) : null}

            {trailingProseWithRefs.map((sec) => (
              <section key={sec.key} className="details-section">
                <h4 className="details-section-heading">{sec.heading}</h4>
                <ul className="details-prose-list">
                  {sec.claims.map((claim, i) => (
                    <li key={i} className="details-prose-item">
                      <span>{claim.value}</span>
                      <CitationMarkers numbers={claim.refs} idPrefix={idPrefix} />
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}

        {references.length > 0 ? (
          <section className="details-section details-references">
            <h4 className="details-section-heading">References</h4>
            <ol className="details-ref-list">
              {references.map((ref) => (
                <li
                  key={ref.sourceId}
                  id={`${idPrefix}-ref-${ref.number}`}
                  className="details-ref-item"
                >
                  <div className="details-ref-source">
                    {ref.source ? (
                      <>
                        <span className="details-ref-title">
                          {ref.source.url ? (
                            <a href={ref.source.url} target="_blank" rel="noopener noreferrer">
                              {ref.source.title}
                            </a>
                          ) : (
                            ref.source.title
                          )}
                        </span>
                        {' — '}
                        <span>{ref.source.author}</span>
                        {ref.source.version ? ` (${ref.source.version})` : ''}
                        {ref.source.doi ? `, DOI: ${ref.source.doi}` : ''}
                        {ref.source.isbn ? `, ISBN: ${ref.source.isbn}` : ''}
                      </>
                    ) : (
                      <span>{ref.sourceId}</span>
                    )}
                  </div>
                  {ref.locators.length > 0 ? (
                    <ul className="details-ref-locators">
                      {ref.locators.map((locator) => (
                        <li key={locator}>{locator}</li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ol>
          </section>
        ) : null}
      </div>
    );
  }

  // Region-only view
  if (activeRegion) {
    const members = index.regions.getExpandedMembers(activeRegion.id);
    const groupedBySystem = new Map<Id, { id: Id; label: string }[]>();

    for (const structureId of members) {
      const structure = index.structuresById.get(structureId);
      if (!structure) continue;
      if (!structureMatchesActiveSystems(structure, state.activeSystemIds, index.systemsById)) {
        continue;
      }
      const primarySystemId = structure.systems[0] ?? 'other';
      const list = groupedBySystem.get(primarySystemId);
      const item = { id: structure.id, label: formatNodeLabel(structure.id, index) };
      if (list) {
        list.push(item);
      } else {
        groupedBySystem.set(primarySystemId, [item]);
      }
    }

    const orderedGroups = index.systems
      .filter((sys) => groupedBySystem.has(sys.id))
      .map((sys) => ({
        system: sys,
        items: (groupedBySystem.get(sys.id) ?? []).sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true })),
      }));

    return (
      <div className="details-content">
        <div className="details-identity">
          <div className="details-title-row">
            <h3 className="details-structure-name">{activeRegion.label}</h3>
            {activeRegion.side === 'left' || activeRegion.side === 'right' ? (
              <span className="details-side-tag">{formatSideText(activeRegion.side)}</span>
            ) : null}
          </div>
          <dl className="details-facts-meta">
            <div className="details-fact-pair">
              <dt>Review</dt>
              <dd>{formatVerificationLabel(activeRegion.verification)}</dd>
            </div>
          </dl>
          {onClearRegion ? (
            <button type="button" className="sidebar-link-btn" onClick={onClearRegion}>
              Clear region selection
            </button>
          ) : null}
        </div>

        <section className="details-section">
          <h4 className="details-section-heading">Structures in {activeRegion.label}</h4>
          {orderedGroups.length === 0 ? (
            <p className="details-empty-body">
              No structures in the currently active systems are assigned to this region.
            </p>
          ) : (
            orderedGroups.map(({ system, items }) => (
              <div key={system.id} className="details-region-system-group">
                <h5 className="details-region-system-heading">
                  <span
                    className="system-swatch"
                    style={{ backgroundColor: `var(${system.colorToken})` }}
                    aria-hidden="true"
                  />
                  <span>{system.label}</span>
                </h5>
                <ul className="details-link-list">
                  {items.map((item) => (
                    <li key={item.id} className="details-link-item">
                      <button
                        type="button"
                        className="details-structure-btn"
                        onClick={() => onSelectStructure(item.id)}
                      >
                        {item.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </section>
      </div>
    );
  }

  // Empty state
  const hasStructures = index.structures.length > 0;
  return (
    <div className="details-empty">
      <p className="details-empty-title">Select a structure or region</p>
      <p className="details-empty-body">
        {hasStructures
          ? 'Click a structure in the 3D viewport, choose a region from the sidebar, or search by name to inspect sourced facts, relationships, and references.'
          : 'No anatomy models or structure records are loaded yet. Once datasets are published, select any structure or region to inspect sourced facts, relationships, and citations.'}
      </p>
    </div>
  );
}
