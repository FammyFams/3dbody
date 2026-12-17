/**
 * Builds a base-path-aware URL for static assets and internal routes.
 * Handles BASE_URL values with or without a trailing slash, and paths with or
 * without a leading slash.
 */
export function assetUrl(
  path: string,
  base: string = import.meta.env.BASE_URL ?? '/',
): string {
  const normalizedBase = `${base.replace(/\/+$/, '')}/`;
  const normalizedPath = path.replace(/^\/+/, '');
  return `${normalizedBase}${normalizedPath}`;
}
