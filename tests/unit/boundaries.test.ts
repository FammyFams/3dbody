import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const FORBIDDEN_PACKAGES = [
  'react',
  'react-dom',
  'three',
  'zustand',
  'astro',
  'node:fs',
  'fs',
];

const IMPORT_SPECIFIER_REGEX =
  /(?:^|\n)\s*(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|(?:\bimport|\brequire)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

function walkFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (/\.(?:ts|tsx|mts|cts|js|mjs)$/.test(entry)) {
      results.push(full);
    }
  }
  return results;
}

function isForbiddenSpecifier(specifier: string): boolean {
  return FORBIDDEN_PACKAGES.some(
    (pkg) =>
      specifier === pkg ||
      specifier.startsWith(`${pkg}/`) ||
      specifier.startsWith(`${pkg}:`),
  );
}

describe('module boundary enforcement for src/lib/**', () => {
  it('forbids importing react, three, zustand, astro, or node:fs anywhere under src/lib/', () => {
    const libRoot = resolve(process.cwd(), 'src/lib');
    const files = walkFiles(libRoot);
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      for (const match of content.matchAll(IMPORT_SPECIFIER_REGEX)) {
        const spec = match[1] ?? match[2];
        if (spec && isForbiddenSpecifier(spec)) {
          violations.push(`${relative(process.cwd(), file)} imports "${spec}"`);
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
