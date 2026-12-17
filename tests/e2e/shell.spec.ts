import { expect, test } from '@playwright/test';

test.describe('3D Body application shell', () => {
  test('renders toolbar, viewport or WebGL fallback, credits navigation, and saves screenshots', async ({
    page,
  }, testInfo) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });

    await page.goto('/3dbody/', { waitUntil: 'networkidle' });

    // Toolbar is visible with application title
    const toolbar = page.getByRole('banner');
    await expect(toolbar).toBeVisible();
    await expect(toolbar.getByRole('heading', { name: '3D Body', level: 1 })).toBeVisible();

    // Either the WebGL canvas or the accessible WebGL fallback must be present
    const canvas = page.locator('main canvas');
    const fallbackHeading = page.getByRole('heading', { name: 'WebGL is unavailable' });
    await expect(canvas.or(fallbackHeading)).toBeVisible();

    // Ensure no horizontal page overflow
    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    const isMobileProject = testInfo.project.name.includes('mobile');

    if (isMobileProject) {
      // Mobile: drawer toggle and bottom sheet collapsed by default
      const systemsButton = toolbar.getByRole('button', { name: 'Systems' });
      await expect(systemsButton).toBeVisible();
      await expect(systemsButton).toHaveAttribute('aria-expanded', 'false');

      const sheetToggle = page.locator('.sheet-toggle');
      await expect(sheetToggle).toBeVisible();
      await expect(sheetToggle).toHaveAttribute('aria-expanded', 'false');

      await page.screenshot({
        path: 'test-results/shell-mobile.png',
        fullPage: false,
      });

      // Verify drawer opens and closes
      await systemsButton.click();
      await expect(systemsButton).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByRole('heading', { name: 'Systems', level: 2 })).toBeVisible();
      await page.screenshot({
        path: 'test-results/shell-mobile-drawer-open.png',
        fullPage: false,
        animations: 'disabled',
      });
      await page.keyboard.press('Escape');
      await expect(systemsButton).toHaveAttribute('aria-expanded', 'false');

      // Verify bottom sheet expands and collapses
      await sheetToggle.click();
      await expect(sheetToggle).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('#atlas-details-sheet-body')).toBeVisible();
      await page.screenshot({
        path: 'test-results/shell-mobile-sheet-open.png',
        fullPage: false,
      });
      await sheetToggle.click();
      await expect(sheetToggle).toHaveAttribute('aria-expanded', 'false');
    } else {
      // Desktop: left sidebar sections & right details empty state visible
      const leftNav = page.getByRole('complementary', { name: 'Atlas navigation' });
      await expect(leftNav).toBeVisible();
      await expect(leftNav.getByRole('heading', { name: 'Systems', level: 2 })).toBeVisible();
      await expect(leftNav.getByRole('heading', { name: 'Regions', level: 2 })).toBeVisible();
      await expect(leftNav.getByRole('heading', { name: 'Tools', level: 2 })).toBeVisible();

      const rightDetails = page.getByRole('complementary', { name: 'Structure details' });
      await expect(rightDetails).toBeVisible();
      await expect(rightDetails.getByText('Select a structure or region')).toBeVisible();

      await page.screenshot({
        path: 'test-results/shell-desktop.png',
        fullPage: false,
      });

      // Verify dark theme toggle and capture dark screenshot
      const themeButton = toolbar.getByRole('button', { name: /Switch to (dark|light) theme/i });
      await themeButton.click();
      await page.screenshot({
        path: 'test-results/shell-desktop-dark.png',
        fullPage: false,
      });
    }

    // Credits page reachable from toolbar link
    const creditsLink = toolbar.getByRole('link', { name: 'Credits' });
    await expect(creditsLink).toBeVisible();
    await creditsLink.click();

    await expect(page).toHaveURL(/\/3dbody\/credits\/?$/);
    await expect(page.getByRole('heading', { name: /Credits & Licensing/i, level: 1 })).toBeVisible();
    await expect(page.getByText('No third-party anatomy assets are bundled yet.')).toBeVisible();

    if (!isMobileProject) {
      await page.screenshot({
        path: 'test-results/credits-desktop.png',
        fullPage: true,
      });
    }

    // About page reachable from Credits navigation
    await page.getByRole('navigation', { name: 'Site navigation' }).getByRole('link', { name: 'About' }).click();
    await expect(page).toHaveURL(/\/3dbody\/about\/?$/);
    await expect(page.getByRole('heading', { name: 'About 3D Body', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Educational-Use Disclaimer', level: 2 })).toBeVisible();

    expect(pageErrors, `Unexpected page errors: ${pageErrors.join('; ')}`).toEqual([]);
    expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join('; ')}`).toEqual([]);
  });
});
