/**
 * Core data contract for 3D Body (M04).
 *
 * Canonical side-independent concepts hold shared prose; sided AnatomicalStructure
 * records (id = `<conceptId>_<side>`) are the common keys for selection, search,
 * URLs, relationships, regions, and mesh bindings.
 *
 * Verification lives on records (`Concept`, `AnatomicalStructure`, `Relationship`,
 * `Region`, `AssetManifestEntry`, `MeshBinding`); every `Claim` carries ≥1 `SourceRef`.
 */

export type Id = string;

export const SIDES = ['left', 'right', 'midline', 'unpaired'] as const;
export type Side = (typeof SIDES)[number];

export type Many<T> = readonly [T, ...T[]];

export const KINDS = [
  'nerve',
  'artery',
  'vein',
  'muscle',
  'bone',
  'tendon',
  'ligament',
  'joint',
  'organ',
  'lymphatic',
  'skin',
  'other',
] as const;
export type Kind = (typeof KINDS)[number];

export const EDGE_TYPES = [
  'part_of',
  'branches_from',
  'continues_as',
  'drains_into',
  'anastomoses_with',
  'adjacent_to',
  'passes_through',
  'articulates_with',
  'innervates',
  'supplies',
  'drains',
  'originates_on',
  'inserts_on',
  'attaches_to',
] as const;
export type EdgeType = (typeof EDGE_TYPES)[number];

export interface Source {
  readonly id: Id;
  readonly title: string;
  readonly author: string;
  readonly version: string;
  readonly url?: string;
  readonly doi?: string;
  readonly isbn?: string;
  readonly accessedOn: string;
}

export type SourceRegistry = Readonly<Record<Id, Source>>;

export interface SourceRef {
  readonly sourceId: Id;
  readonly locator: string;
}

export type Verification =
  | { readonly status: 'draft' }
  | { readonly status: 'ai_source_checked'; readonly model: string; readonly checkedOn: string }
  | {
      readonly status: 'professionally_reviewed';
      readonly reviewer: string;
      readonly credentials: string;
      readonly reviewedOn: string;
    };

export interface Claim<T> {
  readonly value: T;
  readonly sources: Many<SourceRef>;
}

export type Prose = Many<Claim<string>>;

export type TextByKind = {
  nerve: { readonly course?: Prose; readonly sensory?: Prose };
  artery: { readonly course?: Prose };
  vein: { readonly course?: Prose };
  muscle: { readonly action?: Prose };
  bone: Record<never, never>;
  tendon: Record<never, never>;
  ligament: Record<never, never>;
  joint: Record<never, never>;
  organ: Record<never, never>;
  lymphatic: Record<never, never>;
  skin: Record<never, never>;
  other: Record<never, never>;
};

export type Description = {
  [K in Kind]: {
    readonly kind: K;
    readonly summary?: Prose;
    readonly clinical?: Prose;
    readonly variations?: Prose;
  } & TextByKind[K];
}[Kind];

export interface Concept {
  readonly id: Id;
  readonly name: Claim<string>;
  readonly latinName?: Claim<string>;
  readonly aliases?: readonly Claim<string>[];
  readonly description: Description;
  readonly verification: Verification;
}

export type GeometryMode = 'bound' | 'text_only';

export interface AnatomicalStructure {
  readonly id: Id;
  readonly conceptId: Id;
  readonly side: Side;
  readonly systems: Many<Id>;
  readonly fma?: Claim<`FMA:${number}`>;
  readonly descriptionOverride?: Description;
  readonly geometry: GeometryMode;
  readonly sources: Many<SourceRef>;
  readonly verification: Verification;
}

export interface Region {
  readonly id: Id;
  readonly label: string;
  readonly side: Side;
  readonly parentId?: Id;
  readonly members: readonly Claim<Id>[];
  readonly sources: Many<SourceRef>;
  readonly verification: Verification;
}

/** The part of a region that reaches the browser; astro.config.mjs leaves the rest out. */
export type ViewerRegion = Omit<Region, 'members' | 'sources'> & {
  readonly members: readonly Pick<Claim<Id>, 'value'>[];
};

export type Vec3 = readonly [number, number, number];

/** Click zone of a region: a capsule for limbs and the neck, an ellipsoid for the head and trunk. */
export type RegionProxy = CapsuleRegionProxy | EllipsoidRegionProxy;

export interface CapsuleRegionProxy {
  readonly regionId: Id;
  readonly side: Side;
  readonly kind: 'capsule';
  readonly a: Vec3;
  readonly b: Vec3;
  readonly radius: number;
}

export interface EllipsoidRegionProxy {
  readonly regionId: Id;
  readonly side: Side;
  readonly kind: 'ellipsoid';
  readonly center: Vec3;
  /** Half-widths along x, y and z. */
  readonly radii: Vec3;
}

export interface SystemDef {
  readonly id: Id;
  readonly label: string;
  readonly colorToken: string;
  readonly order: number;
  readonly enabled: boolean;
  readonly includes?: readonly Id[];
}

export interface Relationship {
  readonly id: Id;
  readonly type: EdgeType;
  readonly from: Id;
  readonly to: Id;
  readonly crossesMidline?: boolean;
  /** Short scope qualifier covered by the edge sources, e.g. "lateral half (digits 2-3)". */
  readonly note?: string;
  readonly sources: Many<SourceRef>;
  readonly verification: Verification;
}

export interface MeshBinding {
  readonly structureId: Id;
  readonly side: Side;
  readonly assetId: Id;
  readonly nodeName: string;
  readonly sourcePart: string;
  readonly sources: Many<SourceRef>;
  readonly verification: Verification;
}

/** The part of a binding that reaches the browser; astro.config.mjs leaves the rest out. */
export type ViewerBinding = Pick<MeshBinding, 'structureId' | 'side' | 'assetId' | 'nodeName'> & {
  readonly verification: Pick<Verification, 'status'>;
};

export interface AssetLicense {
  readonly id: string;
  readonly url: string;
  readonly noticeUrl: string;
}

export interface AssetManifestEntry {
  readonly id: Id;
  readonly path: string;
  readonly sha256: string;
  /** Size of the GLB file, used to cap how many bundles stay in memory. */
  readonly bytes: number;
  readonly source: string;
  readonly author: string;
  readonly url: string;
  readonly version: string;
  readonly license: AssetLicense;
  readonly attribution: string;
  readonly modifications: Many<string>;
  readonly structureIds: readonly Id[];
  readonly verification: Verification;
}

export interface AssetManifest {
  readonly assets: readonly AssetManifestEntry[];
}

export interface AtlasData {
  readonly sources: readonly Source[];
  readonly concepts: readonly Concept[];
  readonly structures: readonly AnatomicalStructure[];
  readonly relationships: readonly Relationship[];
  readonly regions: readonly Region[];
  readonly systems: readonly SystemDef[];
  readonly manifest: AssetManifest;
  readonly bindings: readonly MeshBinding[];
  readonly regionProxies?: readonly RegionProxy[];
}

/**
 * Decoded geometry inventory supplied by the asset pipeline (or synthetic tests)
 * for `validateBindings(data, inventory)`.
 */
export interface DecodedNodeBounds {
  readonly min: Vec3;
  readonly max: Vec3;
}

export interface DecodedMeshNode {
  readonly nodeName: string;
  readonly extras?: { readonly structureId?: Id };
  readonly bounds: DecodedNodeBounds;
}

export interface DecodedAssetInventory {
  readonly assetId: Id;
  readonly sha256: string;
  readonly nodes: readonly DecodedMeshNode[];
  readonly proxyNodeNames?: readonly string[];
  readonly contextNodes?: readonly DecodedMeshNode[];
}

export type GeometryInventory = readonly DecodedAssetInventory[];

/** Review label for a structure that has a name and a model but no published facts. */
export const IDENTITY_ONLY_REVIEW_LABEL = 'Name checked by AI; no facts yet';
export const IDENTITY_ONLY_NOTE =
  '3D model only. Sourced notes for this structure have not been written yet.';

export function formatVerificationLabel(verification: Verification): string {
  switch (verification.status) {
    case 'ai_source_checked':
      return 'Source-checked by AI';
    case 'professionally_reviewed':
      return 'Professionally reviewed';
    case 'draft':
      return 'Draft';
  }
}

export function isPublished(verification: Verification): boolean {
  return verification.status !== 'draft';
}
