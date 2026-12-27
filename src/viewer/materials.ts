import * as THREE from 'three';
import type { Id, SystemDef } from '@/lib/anatomy/schema';
import type { StructureAppearance } from './appearance';

export type MaterialVisualState =
  | 'normal'
  | 'dimmed'
  | 'ghost'
  | 'see_through'
  | 'hovered'
  | 'selected'
  | 'related_direct'
  | 'related_extended'
  | 'skeleton_context';

/** Organs in front of the selected structure: a hint of their shape, several layers deep. */
const SEE_THROUGH_OPACITY = 0.1;

const FALLBACK_COLORS: Readonly<Record<string, string>> = {
  '--color-system-nerve': '#b8860b',
  '--color-system-artery': '#c42b2b',
  '--color-system-vein': '#2b5fa8',
  '--color-system-cardiovascular': '#8b3a62',
  '--color-system-bone': '#d6ceb8',
  '--color-system-muscle': '#9c4a47',
  '--color-system-tendon': '#a69a88',
  '--color-system-digestive': '#a36a3e',
  '--color-system-respiratory': '#4b7f8c',
  '--color-system-lymph': '#3d7d52',
  '--color-system-urinary': '#9e7b2f',
  '--color-system-endocrine': '#7b5c8a',
  '--color-system-reproductive': '#9c5b74',
  '--color-system-skin': '#c8a98e',
  '--color-selection': '#0891b2',
  '--color-related': '#0d9488',
  '--bg-viewport': '#ebeff3',
};

function readCssColor(token: string, fallback: string): THREE.Color {
  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    const raw = window.getComputedStyle(document.documentElement).getPropertyValue(token).trim();
    if (raw.length > 0) {
      try {
        return new THREE.Color(raw);
      } catch {
        // Fall through to fallback
      }
    }
  }
  return new THREE.Color(FALLBACK_COLORS[token] ?? fallback);
}

function desaturateColor(source: THREE.Color, targetNeutral: THREE.Color, factor: number): THREE.Color {
  const out = source.clone();
  const hsl = { h: 0, s: 0, l: 0 };
  out.getHSL(hsl);
  out.setHSL(hsl.h, hsl.s * (1 - factor * 0.7), hsl.l);
  out.lerp(targetNeutral, factor * 0.45);
  return out;
}

export function appearanceToMaterialState(
  appearance: StructureAppearance,
): MaterialVisualState | null {
  switch (appearance) {
    case 'hidden':
      return null;
    case 'selected':
      return 'selected';
    case 'hovered':
      return 'hovered';
    case 'related_direct':
      return 'related_direct';
    case 'related_extended':
      return 'related_extended';
    case 'region_member':
    case 'normal':
      return 'normal';
    case 'dimmed':
      return 'dimmed';
    case 'ghost':
      return 'ghost';
    case 'see_through':
      return 'see_through';
  }
}

/**
 * Owns cached `MeshStandardMaterial` instances keyed by `(system or organ colour, state)`.
 * Colors are read from CSS custom properties at startup and updated in place on
 * theme changes so meshes never clone materials per frame.
 */
export class AnatomyMaterialLibrary {
  private readonly cache = new Map<string, THREE.MeshStandardMaterial>();
  private readonly systemsById: ReadonlyMap<Id, SystemDef>;
  private ghostOpacity: number;
  private isDark: boolean;

  constructor(systems: readonly SystemDef[], ghostOpacity: number = 0.25, isDark: boolean = false) {
    this.systemsById = new Map(systems.map((s) => [s.id, s]));
    this.ghostOpacity = Math.min(Math.max(ghostOpacity, 0.08), 0.59);
    this.isDark = isDark;
  }

  private getKey(colorKey: string, state: MaterialVisualState): string {
    return `${colorKey}::${state}`;
  }

  /** `colorKey` is a system ID, or a fixed `#rrggbb` colour for organs that have their own shade. */
  private resolveBaseColor(colorKey: string): THREE.Color {
    if (colorKey.startsWith('#')) return new THREE.Color(colorKey);
    const def = this.systemsById.get(colorKey);
    const token = def?.colorToken ?? '--color-system-bone';
    return readCssColor(token, '#9ca3af');
  }

  private configureMaterial(
    mat: THREE.MeshStandardMaterial,
    colorKey: string,
    state: MaterialVisualState,
  ): void {
    const base = this.resolveBaseColor(colorKey);
    const selectionColor = readCssColor('--color-selection', '#0891b2');
    const relatedColor = readCssColor('--color-related', '#0d9488');
    const neutralColor = this.isDark ? new THREE.Color('#2a3542') : new THREE.Color('#b6c0ca');

    mat.emissive.set('#000000');
    mat.emissiveIntensity = 0;
    mat.transparent = false;
    mat.opacity = 1;
    mat.depthTest = true;
    mat.depthWrite = true;
    mat.side = THREE.FrontSide;

    switch (state) {
      case 'normal': {
        mat.color.copy(base);
        mat.roughness = 0.55;
        mat.metalness = 0.04;
        break;
      }
      case 'dimmed': {
        mat.color.copy(desaturateColor(base, neutralColor, 0.72));
        mat.roughness = 0.8;
        mat.metalness = 0;
        // Keep depthWrite true per architecture §5.
        mat.transparent = false;
        mat.opacity = 1;
        mat.depthWrite = true;
        break;
      }
      case 'ghost': {
        mat.color.copy(desaturateColor(base, neutralColor, 0.65));
        mat.roughness = 0.75;
        mat.metalness = 0;
        mat.transparent = true;
        mat.opacity = this.ghostOpacity;
        mat.depthTest = true;
        mat.depthWrite = false;
        break;
      }
      case 'see_through': {
        mat.color.copy(base);
        mat.roughness = 0.75;
        mat.metalness = 0;
        mat.transparent = true;
        mat.opacity = SEE_THROUGH_OPACITY;
        mat.depthWrite = false;
        break;
      }
      case 'skeleton_context': {
        const bone = readCssColor('--color-system-bone', '#d6ceb8');
        mat.color.copy(desaturateColor(bone, neutralColor, 0.55));
        mat.roughness = 0.85;
        mat.metalness = 0;
        mat.transparent = true;
        mat.opacity = 0.22;
        mat.depthTest = true;
        mat.depthWrite = false;
        break;
      }
      case 'hovered': {
        const bright = base.clone().lerp(new THREE.Color('#ffffff'), this.isDark ? 0.25 : 0.18);
        mat.color.copy(bright);
        mat.emissive.copy(base);
        mat.emissiveIntensity = 0.22;
        mat.roughness = 0.45;
        mat.metalness = 0.06;
        break;
      }
      case 'selected': {
        mat.color.copy(selectionColor);
        mat.emissive.copy(selectionColor);
        mat.emissiveIntensity = 0.34;
        mat.roughness = 0.38;
        mat.metalness = 0.08;
        break;
      }
      case 'related_direct': {
        mat.color.copy(base.clone().lerp(relatedColor, 0.55));
        mat.emissive.copy(relatedColor);
        mat.emissiveIntensity = 0.22;
        mat.roughness = 0.45;
        mat.metalness = 0.05;
        break;
      }
      case 'related_extended': {
        mat.color.copy(base.clone().lerp(relatedColor, 0.3));
        mat.emissive.copy(relatedColor);
        mat.emissiveIntensity = 0.12;
        mat.roughness = 0.52;
        mat.metalness = 0.04;
        break;
      }
    }

    mat.needsUpdate = true;
  }

  getMaterial(colorKey: string, state: MaterialVisualState): THREE.MeshStandardMaterial {
    const key = this.getKey(colorKey, state);
    const existing = this.cache.get(key);
    if (existing) {
      return existing;
    }

    const material = new THREE.MeshStandardMaterial();
    this.configureMaterial(material, colorKey, state);
    this.cache.set(key, material);
    return material;
  }

  refreshTheme(isDark: boolean): void {
    this.isDark = isDark;
    for (const [key, mat] of this.cache.entries()) {
      const sep = key.indexOf('::');
      if (sep < 0) continue;
      const colorKey = key.slice(0, sep);
      const state = key.slice(sep + 2) as MaterialVisualState;
      this.configureMaterial(mat, colorKey, state);
    }
  }

  setGhostOpacity(opacity: number): void {
    const clamped = Math.min(Math.max(opacity, 0.08), 0.59);
    if (Math.abs(clamped - this.ghostOpacity) < 1e-3) {
      return;
    }
    this.ghostOpacity = clamped;
    for (const [key, mat] of this.cache.entries()) {
      if (key.endsWith('::ghost')) {
        mat.opacity = clamped;
        mat.needsUpdate = true;
      }
    }
  }

  dispose(): void {
    for (const mat of this.cache.values()) {
      mat.dispose();
    }
    this.cache.clear();
  }
}
