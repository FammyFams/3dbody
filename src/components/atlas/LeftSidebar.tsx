import { useMemo } from 'react';
import type { AtlasIndex, Id, ViewerRegion, Side } from '@/lib/anatomy/index';
import type { AtlasState, RelationScope } from '@/state/atlas';
import { GHOST_OPACITY_THRESHOLD } from '@/viewer/appearance';

export interface LeftSidebarProps {
  readonly index: AtlasIndex;
  readonly state: AtlasState;
  readonly contextOpacity: number;
  readonly showSkeletonContext: boolean;
  readonly onToggleSystem: (systemId: Id) => void;
  readonly onSelectRegion: (regionId: Id | null) => void;
  readonly onSetRelationScope: (scope: RelationScope) => void;
  readonly onSetRelationDepth: (depth: number) => void;
  readonly onSetContextOpacity: (opacity: number) => void;
  readonly onToggleSkeletonContext: (enabled: boolean) => void;
  readonly onHideSelected: () => void;
  readonly onIsolateSelected: () => void;
  readonly onRestoreAll: () => void;
}

interface RegionTreeNode {
  readonly region: ViewerRegion;
  readonly children: readonly RegionTreeNode[];
}

const SIDE_GROUP_ORDER: readonly Side[] = ['left', 'right', 'midline', 'unpaired'];

const SIDE_GROUP_TITLES: Readonly<Record<Side, string>> = {
  left: 'Left',
  right: 'Right',
  midline: 'Midline',
  unpaired: 'Unpaired',
};

const SCOPE_OPTIONS: readonly { readonly value: RelationScope; readonly label: string }[] = [
  { value: 'selected', label: 'Selected only' },
  { value: 'direct', label: 'Direct' },
  { value: 'extended', label: 'Extended' },
  { value: 'region', label: 'Region' },
];

function buildRegionTreesBySide(index: AtlasIndex): readonly {
  readonly side: Side;
  readonly title: string;
  readonly roots: readonly RegionTreeNode[];
}[] {
  const bySide = new Map<Side, ViewerRegion[]>();
  for (const region of index.regions.regions) {
    const list = bySide.get(region.side);
    if (list) {
      list.push(region);
    } else {
      bySide.set(region.side, [region]);
    }
  }

  const buildNode = (region: ViewerRegion, visited: Set<Id>): RegionTreeNode => {
    const childIds = index.regions.childrenByParentId.get(region.id) ?? [];
    const children: RegionTreeNode[] = [];
    for (const childId of childIds) {
      if (visited.has(childId)) continue;
      const child = index.regions.regionsById.get(childId);
      if (!child || child.side !== region.side) continue;
      visited.add(childId);
      children.push(buildNode(child, visited));
    }
    children.sort((a, b) => a.region.label.localeCompare(b.region.label));
    return { region, children };
  };

  const groups: {
    readonly side: Side;
    readonly title: string;
    readonly roots: readonly RegionTreeNode[];
  }[] = [];

  for (const side of SIDE_GROUP_ORDER) {
    const list = bySide.get(side);
    if (!list || list.length === 0) continue;

    const sideIds = new Set(list.map((r) => r.id));
    const rootRegions = list
      .filter((r) => !r.parentId || !sideIds.has(r.parentId))
      .sort((a, b) => a.label.localeCompare(b.label));

    const roots = rootRegions.map((root) => buildNode(root, new Set([root.id])));
    groups.push({ side, title: SIDE_GROUP_TITLES[side], roots });
  }

  return groups;
}

function RegionTreeBranch({
  nodes,
  activeRegionId,
  depth,
  onSelectRegion,
}: {
  readonly nodes: readonly RegionTreeNode[];
  readonly activeRegionId: Id | null;
  readonly depth: number;
  readonly onSelectRegion: (regionId: Id | null) => void;
}) {
  return (
    <ul className={depth === 0 ? 'region-tree-list' : 'region-tree-children'}>
      {nodes.map((node) => {
        const isCurrent = activeRegionId === node.region.id;
        return (
          <li key={node.region.id} className="region-tree-item">
            <button
              type="button"
              className={isCurrent ? 'region-btn region-btn--selected' : 'region-btn'}
              aria-current={isCurrent ? 'true' : undefined}
              onClick={() => onSelectRegion(isCurrent ? null : node.region.id)}
            >
              <span className="region-btn-label">{node.region.label}</span>
              {isCurrent ? <span className="region-btn-status">Selected</span> : null}
            </button>
            {node.children.length > 0 ? (
              <RegionTreeBranch
                nodes={node.children}
                activeRegionId={activeRegionId}
                depth={depth + 1}
                onSelectRegion={onSelectRegion}
              />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function LeftSidebar({
  index,
  state,
  contextOpacity,
  showSkeletonContext,
  onToggleSystem,
  onSelectRegion,
  onSetRelationScope,
  onSetRelationDepth,
  onSetContextOpacity,
  onToggleSkeletonContext,
  onHideSelected,
  onIsolateSelected,
  onRestoreAll,
}: LeftSidebarProps) {
  const enabledSystems = index.enabledSystems;
  const disabledSystems = useMemo(
    () => index.systems.filter((s) => !s.enabled),
    [index.systems],
  );
  const regionGroups = useMemo(() => buildRegionTreesBySide(index), [index]);

  const activeSet = useMemo(() => new Set(state.activeSystemIds), [state.activeSystemIds]);
  const isSingleActiveSystem = state.activeSystemIds.length <= 1;

  const hasSelection = state.selectedId !== null;
  const hasVisibilityOverrides = state.hiddenIds.length > 0 || state.isolateIds !== null;
  const depthEnabled = state.relationScope === 'extended';
  const contextPercent = Math.round(contextOpacity * 100);
  const isGhostMode = contextOpacity < GHOST_OPACITY_THRESHOLD;

  return (
    <>
      <section className="sidebar-section" aria-labelledby="nav-systems-heading">
        <h2 id="nav-systems-heading" className="sidebar-section-heading">
          Systems
        </h2>

        {enabledSystems.length === 0 ? (
          <p className="sidebar-status">No anatomical systems enabled.</p>
        ) : (
          <>
            <ul className="system-list">
              {enabledSystems.map((sys) => {
                const checked = activeSet.has(sys.id);
                const lockedLast = checked && isSingleActiveSystem;
                return (
                  <li key={sys.id} className="system-item">
                    <label
                      className={
                        lockedLast ? 'system-label system-label--locked' : 'system-label'
                      }
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        aria-disabled={lockedLast ? 'true' : undefined}
                        aria-describedby={lockedLast ? 'systems-last-active-note' : undefined}
                        onChange={() => {
                          if (lockedLast) return;
                          onToggleSystem(sys.id);
                        }}
                      />
                      <span
                        className="system-swatch"
                        style={{ backgroundColor: `var(${sys.colorToken})` }}
                        aria-hidden="true"
                      />
                      <span className="system-name">{sys.label}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
            <p
              id="systems-last-active-note"
              className={isSingleActiveSystem ? 'sidebar-helper' : 'sr-only'}
            >
              At least one system must remain active.
            </p>
          </>
        )}

        {disabledSystems.length > 0 ? (
          <div className="system-unavailable-group">
            <h3 className="sidebar-subheading">Not yet available</h3>
            <ul className="system-unavailable-list">
              {disabledSystems.map((sys) => (
                <li key={sys.id} className="system-unavailable-item">
                  <span
                    className="system-swatch system-swatch--muted"
                    style={{ backgroundColor: `var(${sys.colorToken})` }}
                    aria-hidden="true"
                  />
                  <span className="system-name">
                    {sys.label}
                    <span className="sr-only"> — not yet available</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section className="sidebar-section" aria-labelledby="nav-regions-heading">
        <div className="sidebar-section-header">
          <h2 id="nav-regions-heading" className="sidebar-section-heading">
            Regions
          </h2>
          {state.regionId !== null ? (
            <button
              type="button"
              className="sidebar-link-btn"
              onClick={() => onSelectRegion(null)}
            >
              Clear region
            </button>
          ) : null}
        </div>

        {regionGroups.length === 0 ? (
          <p className="sidebar-status">No regions indexed yet.</p>
        ) : (
          <div className="region-groups">
            {regionGroups.map((group) => (
              <div key={group.side} className="region-group">
                <h3 className="sidebar-subheading">{group.title}</h3>
                <RegionTreeBranch
                  nodes={group.roots}
                  activeRegionId={state.regionId}
                  depth={0}
                  onSelectRegion={onSelectRegion}
                />
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="sidebar-section" aria-labelledby="nav-tools-heading">
        <h2 id="nav-tools-heading" className="sidebar-section-heading">
          Tools
        </h2>

        <fieldset className="tool-fieldset">
          <legend className="tool-legend">Relationship scope</legend>
          <div className="tool-radio-list">
            {SCOPE_OPTIONS.map((opt) => (
              <label key={opt.value} className="tool-radio-label">
                <input
                  type="radio"
                  name="atlas-relation-scope"
                  value={opt.value}
                  checked={state.relationScope === opt.value}
                  onChange={() => onSetRelationScope(opt.value)}
                />
                <span>{opt.label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="tool-control">
          <div className="tool-control-row">
            <label htmlFor="tool-depth-slider" className="tool-label">
              Trace depth
            </label>
            <span className="tool-value">{Math.max(1, state.relationDepth)}</span>
          </div>
          <input
            id="tool-depth-slider"
            type="range"
            className="tool-slider"
            min={1}
            max={8}
            step={1}
            value={Math.max(1, state.relationDepth)}
            disabled={!depthEnabled}
            aria-describedby={!depthEnabled ? 'tool-depth-disabled-reason' : undefined}
            onChange={(e) => onSetRelationDepth(Number(e.target.value))}
          />
          {!depthEnabled ? (
            <p id="tool-depth-disabled-reason" className="sidebar-helper">
              Enable Extended scope to adjust trace depth.
            </p>
          ) : null}
        </div>

        <div className="tool-control">
          <div className="tool-control-row">
            <label htmlFor="tool-context-opacity" className="tool-label">
              Context opacity
            </label>
            <span className="tool-value">
              {contextPercent}% ({isGhostMode ? 'Ghost' : 'Dimmed'})
            </span>
          </div>
          <input
            id="tool-context-opacity"
            type="range"
            className="tool-slider"
            min={15}
            max={100}
            step={5}
            value={contextPercent}
            aria-describedby="tool-context-opacity-note"
            onChange={(e) => onSetContextOpacity(Number(e.target.value) / 100)}
          />
          <p id="tool-context-opacity-note" className="sidebar-helper">
            Below 60% switches non-highlighted context to transparent non-pickable ghost mode.
          </p>
        </div>

        <div className="tool-control">
          <label className="tool-checkbox-label">
            <input
              type="checkbox"
              checked={showSkeletonContext}
              onChange={(e) => onToggleSkeletonContext(e.target.checked)}
            />
            <span>Show skeleton context</span>
          </label>
          <p className="sidebar-helper">
            Shows the overview skeleton faintly when the Skeletal system is inactive.
          </p>
        </div>

        <div className="tool-actions">
          <button
            type="button"
            className="tool-btn"
            disabled={!hasSelection}
            aria-describedby={!hasSelection ? 'tool-selection-required-note' : undefined}
            onClick={onHideSelected}
          >
            Hide selected
          </button>
          <button
            type="button"
            className="tool-btn"
            disabled={!hasSelection}
            aria-describedby={!hasSelection ? 'tool-selection-required-note' : undefined}
            onClick={onIsolateSelected}
          >
            Isolate selected
          </button>
          <button
            type="button"
            className="tool-btn"
            disabled={!hasVisibilityOverrides}
            aria-describedby={!hasVisibilityOverrides ? 'tool-restore-disabled-note' : undefined}
            onClick={onRestoreAll}
          >
            Restore all
          </button>
        </div>

        {!hasSelection ? (
          <p id="tool-selection-required-note" className="sidebar-helper">
            Select a structure to hide or isolate it.
          </p>
        ) : null}
        {!hasVisibilityOverrides ? (
          <p id="tool-restore-disabled-note" className="sr-only">
            No structures are currently hidden or isolated.
          </p>
        ) : (
          <p className="sidebar-helper">
            {[
              state.hiddenIds.length > 0 ? `${state.hiddenIds.length} hidden` : null,
              state.isolateIds !== null ? `isolated (${state.isolateIds.length})` : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
      </section>
    </>
  );
}
