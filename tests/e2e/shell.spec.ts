import { expect, test } from '@playwright/test';

test.describe('3D Body application shell', () => {
  test('renders toolbar, sidebar controls, honest empty states, browse/credits/about navigation, and mobile mutual exclusion', async ({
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

      // Open bottom sheet first, then open Systems drawer -> bottom sheet must close (mutually exclusive)
      await sheetToggle.click();
      await expect(sheetToggle).toHaveAttribute('aria-expanded', 'true');
      await expect(page.locator('#atlas-details-sheet-body')).toBeVisible();

      await page.screenshot({
        path: 'test-results/shell-mobile-sheet-open.png',
        fullPage: false,
      });

      await systemsButton.click();
      await expect(systemsButton).toHaveAttribute('aria-expanded', 'true');
      await expect(sheetToggle).toHaveAttribute('aria-expanded', 'false');
      await expect(page.locator('#atlas-details-sheet-body')).toBeHidden();
      await expect(page.getByRole('heading', { name: 'Systems', level: 2 })).toBeVisible();

      // Verify keyboard search combobox inside mobile drawer on empty index
      const mobileSearch = page.locator('#atlas-mobile-search-input');
      await mobileSearch.fill('median');
      await expect(mobileSearch).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByText('No anatomical structures are indexed yet.')).toBeVisible();
      // First Escape closes the listbox without dismissing the drawer
      await mobileSearch.press('Escape');
      await expect(mobileSearch).toHaveAttribute('aria-expanded', 'false');
      await expect(systemsButton).toHaveAttribute('aria-expanded', 'true');
      // Second Escape clears the search query
      await mobileSearch.press('Escape');
      await expect(mobileSearch).toHaveValue('');

      await page.screenshot({
        path: 'test-results/shell-mobile-drawer-open.png',
        fullPage: false,
        animations: 'disabled',
      });

      // Browse link inside mobile drawer footer
      const mobileBrowseLink = page.locator('#atlas-nav-drawer').getByRole('link', { name: 'Browse' });
      await expect(mobileBrowseLink).toBeVisible();

      // Next Escape dismisses the mobile drawer cleanly
      await page.keyboard.press('Escape');
      await expect(systemsButton).toHaveAttribute('aria-expanded', 'false');
    } else {
      // Desktop: view buttons, labels/pick-region toggles, search combobox, sidebar controls
      await expect(toolbar.getByRole('button', { name: 'Front view' })).toBeVisible();
      await expect(toolbar.getByRole('button', { name: 'Back view' })).toBeVisible();
      await expect(toolbar.getByRole('button', { name: 'Left lateral view' })).toBeVisible();
      await expect(toolbar.getByRole('button', { name: 'Right lateral view' })).toBeVisible();
      await expect(toolbar.getByRole('button', { name: 'Reset 3D camera view' })).toBeVisible();

      const labelsToggle = toolbar.getByRole('button', { name: 'Labels' });
      await expect(labelsToggle).toHaveAttribute('aria-pressed', 'true');
      await labelsToggle.click();
      await expect(labelsToggle).toHaveAttribute('aria-pressed', 'false');

      const regionPickToggle = toolbar.getByRole('button', { name: 'Pick region' });
      await expect(regionPickToggle).toHaveAttribute('aria-pressed', 'false');
      await regionPickToggle.click();
      await expect(regionPickToggle).toHaveAttribute('aria-pressed', 'true');
      await regionPickToggle.click();
      await expect(regionPickToggle).toHaveAttribute('aria-pressed', 'false');

      // Keyboard search combobox works cleanly on empty index
      const searchInput = toolbar.getByRole('combobox', { name: 'Search anatomical structures' });
      await expect(searchInput).toBeVisible();
      await searchInput.fill('median');
      await expect(searchInput).toHaveAttribute('aria-expanded', 'true');
      await expect(page.getByText('No anatomical structures are indexed yet.')).toBeVisible();
      await searchInput.press('Escape');
      await expect(searchInput).toHaveAttribute('aria-expanded', 'false');
      await searchInput.press('Escape');
      await expect(searchInput).toHaveValue('');

      // Left sidebar: real Systems checkboxes + unavailable systems without checkboxes + honest empty Regions + Tools
      const leftNav = page.getByRole('complementary', { name: 'Atlas navigation' });
      await expect(leftNav).toBeVisible();
      await expect(leftNav.getByRole('heading', { name: 'Systems', level: 2 })).toBeVisible();
      await expect(leftNav.getByRole('checkbox', { name: 'Nervous' })).toBeChecked();
      await expect(leftNav.getByRole('checkbox', { name: 'Arterial' })).not.toBeChecked();
      await expect(leftNav.getByRole('heading', { name: 'Not yet available', level: 3 })).toBeVisible();
      await expect(leftNav.getByRole('checkbox', { name: 'Lymphatic' })).toHaveCount(0);

      // Regions honest empty state
      await expect(leftNav.getByRole('heading', { name: 'Regions', level: 2 })).toBeVisible();
      await expect(leftNav.getByText('No regions indexed yet.')).toBeVisible();

      // Tools controls present and appropriately enabled/disabled
      await expect(leftNav.getByRole('heading', { name: 'Tools', level: 2 })).toBeVisible();
      await expect(leftNav.getByRole('radio', { name: 'Direct' })).toBeChecked();
      await expect(leftNav.getByRole('button', { name: 'Hide selected' })).toBeDisabled();
      await expect(leftNav.getByRole('button', { name: 'Isolate selected' })).toBeDisabled();
      await expect(leftNav.getByRole('button', { name: 'Restore all' })).toBeDisabled();

      // Right details panel honest empty state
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

      // Browse page reachable from desktop toolbar link
      const browseLink = toolbar.getByRole('link', { name: 'Browse' });
      await expect(browseLink).toBeVisible();
      await browseLink.click();
      await expect(page).toHaveURL(/\/3dbody\/browse\/?$/);
      await expect(page.getByRole('heading', { name: 'Text Anatomy Browser', level: 1 })).toBeVisible();
      await expect(page.getByRole('heading', { name: 'No structures published yet', level: 2 })).toBeVisible();

      // Navigate back to Atlas for Credits link check
      await page.getByRole('navigation', { name: 'Site navigation' }).getByRole('link', { name: 'Atlas' }).click();
      await expect(page).toHaveURL(/\/3dbody\/?$/);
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

    // Browse page reachable from Credits navigation (verifies mobile path too)
    await page.getByRole('navigation', { name: 'Site navigation' }).getByRole('link', { name: 'Browse' }).click();
    await expect(page).toHaveURL(/\/3dbody\/browse\/?$/);
    await expect(page.getByRole('heading', { name: 'Text Anatomy Browser', level: 1 })).toBeVisible();

    // About page reachable from Browse navigation
    await page.getByRole('navigation', { name: 'Site navigation' }).getByRole('link', { name: 'About' }).click();
    await expect(page).toHaveURL(/\/3dbody\/about\/?$/);
    await expect(page.getByRole('heading', { name: 'About 3D Body', level: 1 })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Educational-Use Disclaimer', level: 2 })).toBeVisible();

    expect(pageErrors, `Unexpected page errors: ${pageErrors.join('; ')}`).toEqual([]);
    expect(consoleErrors, `Unexpected console errors: ${consoleErrors.join('; ')}`).toEqual([]);
  });
});
