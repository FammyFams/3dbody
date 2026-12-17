import { describe, expect, it } from 'vitest';
import { assetUrl } from '@/lib/paths';

describe('assetUrl', () => {
  it('joins a base without trailing slash and a relative path', () => {
    expect(assetUrl('favicon.svg', '/3dbody')).toBe('/3dbody/favicon.svg');
    expect(assetUrl('models/skull.glb', '/3dbody')).toBe('/3dbody/models/skull.glb');
  });

  it('handles a base with a trailing slash without duplicating slashes', () => {
    expect(assetUrl('favicon.svg', '/3dbody/')).toBe('/3dbody/favicon.svg');
    expect(assetUrl('/favicon.svg', '/3dbody/')).toBe('/3dbody/favicon.svg');
  });

  it('handles a path with leading slashes', () => {
    expect(assetUrl('/credits', '/3dbody')).toBe('/3dbody/credits');
    expect(assetUrl('///about/', '/3dbody')).toBe('/3dbody/about/');
  });

  it('handles empty or root path against a subpath base', () => {
    expect(assetUrl('', '/3dbody')).toBe('/3dbody/');
    expect(assetUrl('/', '/3dbody')).toBe('/3dbody/');
    expect(assetUrl('', '/3dbody/')).toBe('/3dbody/');
  });

  it('handles root base "/" and empty base ""', () => {
    expect(assetUrl('favicon.svg', '/')).toBe('/favicon.svg');
    expect(assetUrl('/credits', '/')).toBe('/credits');
    expect(assetUrl('', '/')).toBe('/');
    expect(assetUrl('favicon.svg', '')).toBe('/favicon.svg');
  });

  it('defaults to import.meta.env.BASE_URL when base is omitted', () => {
    const resolved = assetUrl('favicon.svg');
    expect(resolved.endsWith('/favicon.svg')).toBe(true);
    expect(resolved.includes('//')).toBe(false);
  });
});
