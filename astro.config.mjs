import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

/**
 * Data the pages never show. It stays in the repository, where the tests check it, but is not sent to
 * the browser: why each mesh belongs to its structure, and why each structure belongs to its region.
 * The types `ViewerBinding` and `ViewerRegion` describe what is left.
 */
const SLIM_DATA = {
  '/src/data/mesh-bindings.json': ({ bindings }) => ({
    bindings: bindings.map(({ structureId, side, assetId, nodeName, verification }) => ({
      structureId,
      side,
      assetId,
      nodeName,
      verification: { status: verification.status },
    })),
  }),
  '/src/data/regions.json': ({ regions }) => ({
    regions: regions.map(({ sources: _sources, members, ...region }) => ({
      ...region,
      members: members.map(({ value }) => ({ value })),
    })),
  }),
};

const slimData = {
  name: 'slim-data',
  enforce: 'pre',
  transform(code, id) {
    const file = id.split('?')[0];
    const slim = Object.entries(SLIM_DATA).find(([path]) => file.endsWith(path))?.[1];
    return slim ? { code: JSON.stringify(slim(JSON.parse(code))), map: null } : null;
  },
};

export default defineConfig({
  site: 'https://fammyfams.github.io',
  base: '/3dbody',
  output: 'static',
  trailingSlash: 'ignore',
  integrations: [react()],
  vite: { plugins: [slimData] },
});
