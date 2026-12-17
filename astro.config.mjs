import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

export default defineConfig({
  site: 'https://fammyfams.github.io',
  base: '/3dbody',
  output: 'static',
  trailingSlash: 'ignore',
  integrations: [react()],
});
