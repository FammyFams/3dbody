# 3D Body

A free, static interactive 3D human anatomy study atlas built for medical students.

- **Live site:** https://fammyfams.github.io/3dbody/

## Development

Requires Node.js 22 (see `.nvmrc`) and npm.

```bash
npm ci
npm run dev
```

### Verification commands

- `npm run typecheck` — run `astro check`
- `npm run test` — run unit tests with Vitest
- `npm run build` — build the static site to `dist/`
- `npm run preview` — preview the built site at `http://localhost:4321/3dbody/`
- `npm run check` — run typecheck, unit tests, and build
- `npm run test:e2e` — run Playwright end-to-end tests (desktop & mobile viewports)

## Licensing

Application source code is licensed under the MIT License (see `LICENSE`).
Third-party 3D anatomy models and datasets are licensed separately by their respective authors; see the Credits page (`/credits`) and `public/models/LICENSE` when assets are bundled.

## Educational Disclaimer

3D Body is an educational study aid only. It is **not** a medical or diagnostic tool, does not represent patient-specific anatomy, and should not be used for clinical decision-making. Study notes may include AI-assisted content that is source-checked against standard references, but are not professionally peer-reviewed unless explicitly marked.
