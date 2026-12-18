import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

/**
 * The viewer only needs to know which mesh belongs to which structure and whether that link is
 * published. The source notes of each binding stay in the repository, where the tests check them.
 */
const slimMeshBindings = {
  name: 'slim-mesh-bindings',
  enforce: 'pre',
  transform(code, id) {
    if (!id.split('?')[0].endsWith('/src/data/mesh-bindings.json')) return null;
    const bindings = JSON.parse(code).bindings.map(({ structureId, side, assetId, nodeName, verification }) => ({
      structureId,
      side,
      assetId,
      nodeName,
      verification: { status: verification.status },
    }));
    return { code: JSON.stringify({ bindings }), map: null };
  },
};

export default defineConfig({
  site: 'https://fammyfams.github.io',
  base: '/3dbody',
  output: 'static',
  trailingSlash: 'ignore',
  integrations: [react()],
  vite: { plugins: [slimMeshBindings] },
});
