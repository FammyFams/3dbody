import { inflateSync } from 'node:zlib';
import { expect, type Page } from '@playwright/test';

export interface RuntimeErrorTracker {
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
  readonly blockedExternalUrls: string[];
  assertClean: () => void;
}

/**
 * Blocks all third-party network requests so e2e runs stay hermetically local
 * and fail loudly if the app unexpectedly requires an external CDN.
 */
export async function setupIsolatedPage(
  page: Page,
  { welcome = false }: { readonly welcome?: boolean } = {},
): Promise<RuntimeErrorTracker> {
  // The welcome screen covers the app, so only the test about it lets it appear.
  if (!welcome) {
    await page.addInitScript(() => {
      try {
        sessionStorage.setItem('3dbody-welcomed', '1');
      } catch {
        // Blank pages have no storage.
      }
    });
  }

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const blockedExternalUrls: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  await page.route('**/*', (route) => {
    const url = route.request().url();
    if (
      url.startsWith('http://localhost:') ||
      url.startsWith('http://127.0.0.1:') ||
      url.startsWith('data:') ||
      url.startsWith('blob:')
    ) {
      return route.continue();
    }
    blockedExternalUrls.push(url);
    return route.abort();
  });

  return {
    consoleErrors,
    pageErrors,
    blockedExternalUrls,
    assertClean() {
      expect(pageErrors, `Unexpected page errors: ${pageErrors.join('; ')}`).toEqual([]);
      expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join('; ')}`).toEqual([]);
      expect(
        blockedExternalUrls,
        `Unexpected third-party requests: ${blockedExternalUrls.join(', ')}`,
      ).toEqual([]);
    },
  };
}

/**
 * Waits for the WebGL canvas to mount, GLB loading overlay to clear, and
 * initial camera / R3F frames to settle.
 */
export async function waitForViewportReady(page: Page, settleMs = 750): Promise<void> {
  const canvas = page.locator('main canvas');
  await expect(canvas).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.viewport-overlay--loading')).toHaveCount(0, { timeout: 25_000 });
  await page.waitForTimeout(settleMs);
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

export interface PngPixelAnalysis {
  readonly width: number;
  readonly height: number;
  readonly totalPixels: number;
  readonly nonBackgroundPixels: number;
  readonly nonBackgroundRatio: number;
  readonly backgroundRgb: readonly [number, number, number];
}

/**
 * Pure Node PNG decoder (8-bit RGB/RGBA, non-interlaced) using `node:zlib`
 * to verify the WebGL canvas actually rendered anatomy pixels without requiring
 * `preserveDrawingBuffer` or extra image libraries.
 */
export function analyzeCanvasPng(png: Buffer, tolerance = 22): PngPixelAnalysis {
  const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (png.length < 24 || !png.subarray(0, 8).equals(PNG_SIG)) {
    throw new Error('Invalid PNG buffer');
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  while (offset + 8 <= png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.subarray(offset + 4, offset + 8).toString('ascii');
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd > png.length) break;

    if (type === 'IHDR') {
      width = png.readUInt32BE(dataStart);
      height = png.readUInt32BE(dataStart + 4);
      bitDepth = png.readUInt8(dataStart + 8);
      colorType = png.readUInt8(dataStart + 9);
    } else if (type === 'IDAT') {
      idatChunks.push(png.subarray(dataStart, dataEnd));
    } else if (type === 'IEND') {
      break;
    }

    offset = dataEnd + 4; // skip CRC
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(
      `Unsupported PNG format (width=${width}, height=${height}, bitDepth=${bitDepth}, colorType=${colorType})`,
    );
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idatChunks));
  const pixels = Buffer.alloc(height * stride);

  let inPos = 0;
  for (let y = 0; y < height; y += 1) {
    const filter = raw[inPos++] ?? 0;
    const rowStart = y * stride;
    const prevRowStart = (y - 1) * stride;

    for (let x = 0; x < stride; x += 1) {
      const byte = raw[inPos++] ?? 0;
      const a = x >= bpp ? (pixels[rowStart + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (pixels[prevRowStart + x] ?? 0) : 0;
      const c = y > 0 && x >= bpp ? (pixels[prevRowStart + x - bpp] ?? 0) : 0;

      let recon = byte;
      if (filter === 1) {
        recon = (byte + a) & 0xff;
      } else if (filter === 2) {
        recon = (byte + b) & 0xff;
      } else if (filter === 3) {
        recon = (byte + ((a + b) >> 1)) & 0xff;
      } else if (filter === 4) {
        recon = (byte + paethPredictor(a, b, c)) & 0xff;
      }
      pixels[rowStart + x] = recon;
    }
  }

  // Sample top-left pixel (slightly inset to avoid any 1px border) as background reference.
  const sampleX = Math.min(4, width - 1);
  const sampleY = Math.min(4, height - 1);
  const bgOffset = sampleY * stride + sampleX * bpp;
  const bgR = pixels[bgOffset] ?? 0;
  const bgG = pixels[bgOffset + 1] ?? 0;
  const bgB = pixels[bgOffset + 2] ?? 0;

  let nonBackgroundPixels = 0;
  const totalPixels = width * height;
  for (let i = 0; i < totalPixels; i += 1) {
    const p = i * bpp;
    const r = pixels[p] ?? 0;
    const g = pixels[p + 1] ?? 0;
    const b = pixels[p + 2] ?? 0;
    const diff = Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB);
    if (diff > tolerance) {
      nonBackgroundPixels += 1;
    }
  }

  return {
    width,
    height,
    totalPixels,
    nonBackgroundPixels,
    nonBackgroundRatio: nonBackgroundPixels / totalPixels,
    backgroundRgb: [bgR, bgG, bgB],
  };
}
