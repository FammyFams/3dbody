import { expect, test } from '@playwright/test';
import { setupIsolatedPage, waitForViewportReady } from './helpers';

test.describe('3D Body shell, deep links, search, browse, and mobile layout', () => {
  test('deep link region persists across system switches and left/right regions separate sides', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'Desktop sidebar flow');
    const tracker = await setupIsolatedPage(page);

    await page.goto('/3dbody/?region=forearm_right&systems=nervous,skeletal', {
      waitUntil: 'networkidle',
    });
    await waitForViewportReady(page);

    const leftNav = page.getByRole('complementary', { name: 'Atlas navigation' });
    const rightDetails = page.getByRole('complementary', { name: 'Structure details' });

    // Region details show Right Forearm with Median nerve (right) and Radius (right)
    await expect(rightDetails.getByRole('heading', { name: 'Right Forearm', level: 3 })).toBeVisible();
    await expect(rightDetails.getByRole('button', { name: 'Median nerve (right)' })).toBeVisible();
    await expect(rightDetails.getByRole('button', { name: 'Radius (right)' })).toBeVisible();

    // Switch to Arterial (enable Arterial, disable Nervous & Skeletal) -> Right Forearm persists and lists Radial artery (right)
    await leftNav.getByRole('checkbox', { name: 'Arterial' }).check();
    await leftNav.getByRole('checkbox', { name: 'Nervous' }).uncheck();
    await leftNav.getByRole('checkbox', { name: 'Skeletal' }).uncheck();

    await expect(page).toHaveURL(/region=forearm_right/);
    await expect(rightDetails.getByRole('heading', { name: 'Right Forearm', level: 3 })).toBeVisible();
    await expect(rightDetails.getByRole('button', { name: 'Radial artery (right)' })).toBeVisible();

    // Switch to Venous -> Right Forearm persists and lists Cephalic vein (right)
    await leftNav.getByRole('checkbox', { name: 'Venous' }).check();
    await leftNav.getByRole('checkbox', { name: 'Arterial' }).uncheck();

    await expect(page).toHaveURL(/region=forearm_right/);
    await expect(rightDetails.getByRole('heading', { name: 'Right Forearm', level: 3 })).toBeVisible();
    await expect(rightDetails.getByRole('button', { name: 'Cephalic vein (right)' })).toBeVisible();

    // Left vs right: forearm_left lists (left) structures only
    await page.goto('/3dbody/?region=forearm_left&systems=nervous,skeletal,arterial,venous', {
      waitUntil: 'networkidle',
    });
    await waitForViewportReady(page);

    await expect(rightDetails.getByRole('heading', { name: 'Left Forearm', level: 3 })).toBeVisible();
    const regionButtons = await rightDetails.locator('.details-structure-btn').allTextContents();
    expect(regionButtons.length).toBeGreaterThan(5);
    for (const label of regionButtons) {
      expect(label, `Expected only (left) structures in forearm_left, got "${label}"`).toContain(
        '(left)',
      );
      expect(label).not.toContain('(right)');
    }

    await page.screenshot({
      path: 'test-results/desktop-forearm-left.png',
      fullPage: false,
    });

    tracker.assertClean();
  });

  test('search selects Median nerve (right) and Radial artery (right) with grouped references and back/forward history', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'Desktop search flow');
    const tracker = await setupIsolatedPage(page);

    await page.goto('/3dbody/', { waitUntil: 'networkidle' });
    await waitForViewportReady(page);

    const toolbar = page.getByRole('banner');
    const rightDetails = page.getByRole('complementary', { name: 'Structure details' });
    const searchInput = toolbar.getByRole('combobox', { name: 'Search anatomical structures' });

    // Search "median" -> choose "Median nerve" (Right)
    await searchInput.fill('median');
    await expect(searchInput).toHaveAttribute('aria-expanded', 'true');
    const medianRightOption = page
      .locator('[role="option"]')
      .filter({ hasText: 'Median nerve' })
      .filter({ hasText: 'Right' })
      .first();
    await expect(medianRightOption).toBeVisible();
    await medianRightOption.click();

    await expect(page).toHaveURL(/structure=median_nerve_right/);
    await expect(rightDetails.getByRole('heading', { name: 'Median nerve', level: 3 })).toBeVisible();
    await expect(rightDetails.getByText('Source-checked by AI')).toBeVisible();
    await expect(rightDetails.getByRole('heading', { name: 'References', level: 4 })).toBeVisible();
    const medianRefCount = await rightDetails.locator('.details-ref-item').count();
    expect(medianRefCount).toBeGreaterThan(0);

    // Search "radial artery" -> choose "Radial artery" (Right) to verify FMA + grouped references
    await searchInput.fill('radial artery');
    const radialRightOption = page
      .locator('[role="option"]')
      .filter({ hasText: 'Radial artery' })
      .filter({ hasText: 'Right' })
      .first();
    await expect(radialRightOption).toBeVisible();
    await radialRightOption.click();

    await expect(page).toHaveURL(/structure=radial_artery_right/);
    await expect(rightDetails.getByRole('heading', { name: 'Radial artery', level: 3 })).toBeVisible();
    await expect(rightDetails.getByText('Source-checked by AI')).toBeVisible();
    await expect(rightDetails.locator('code', { hasText: /^FMA:\d+$/ })).toBeVisible();

    // Grouped references: each source appears only once, with distinct locators listed beneath
    const refTitles = await rightDetails.locator('.details-ref-title').allTextContents();
    expect(refTitles.length).toBeGreaterThan(0);
    expect(new Set(refTitles).size).toBe(refTitles.length);
    const locatorItems = await rightDetails.locator('.details-ref-locators li').count();
    expect(locatorItems).toBeGreaterThanOrEqual(refTitles.length);

    // Browser Back restores Median nerve (right)
    await page.goBack();
    await expect(page).toHaveURL(/structure=median_nerve_right/);
    await expect(rightDetails.getByRole('heading', { name: 'Median nerve', level: 3 })).toBeVisible();

    // Browser Forward restores Radial artery (right)
    await page.goForward();
    await expect(page).toHaveURL(/structure=radial_artery_right/);
    await expect(rightDetails.getByRole('heading', { name: 'Radial artery', level: 3 })).toBeVisible();

    tracker.assertClean();
  });

  test('links on the browse page land on their entry', async ({ page }) => {
    const topOf = (id: string) => page.locator(`#${id}`).evaluate((el) => Math.round(el.getBoundingClientRect().top));
    await page.goto('/3dbody/browse/#kidney_left', { waitUntil: 'load' });
    await expect.poll(() => topOf('kidney_left')).toBeGreaterThanOrEqual(0);
    await expect.poll(() => topOf('kidney_left')).toBeLessThan(120);
    await page.locator('#kidney_left').getByRole('link', { name: 'Renal artery (left)' }).click();
    await expect.poll(() => topOf('renal_artery_left')).toBeGreaterThanOrEqual(0);
    await expect.poll(() => topOf('renal_artery_left')).toBeLessThan(120);
  });

  test('browse page lists real structures with anchors and works without JavaScript', async ({
    browser,
  }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'Static no-JS check runs once on desktop');
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    const tracker = await setupIsolatedPage(page);

    try {
      await page.goto('/3dbody/browse/', { waitUntil: 'domcontentloaded' });

      await expect(
        page.getByRole('heading', { name: 'Text Anatomy Browser', level: 1 }),
      ).toBeVisible();

      // Lists real structures with unique anchors
      const articles = page.locator('article.browse-structure');
      const count = await articles.count();
      expect(count).toBeGreaterThanOrEqual(160);

      await expect(page.locator('#median_nerve_right')).toBeVisible();
      await expect(page.locator('#radial_artery_right')).toBeVisible();
      await expect(page.locator('#radius_right')).toBeVisible();

      // Grouped references at bottom of page (each source appears once)
      const refCount = await page.locator('.browse-ref-item').count();
      expect(refCount).toBeGreaterThan(0);
      const refLinks = await page.locator('.browse-ref-item a[href^="http"]').evaluateAll((els) =>
        els.map((el) => (el as HTMLAnchorElement).href),
      );
      expect(new Set(refLinks).size).toBe(refLinks.length);

      // Static navigation links to Credits and About also work without JS
      await page.getByRole('navigation', { name: 'Site navigation' }).getByRole('link', { name: 'Credits' }).click();
      await expect(page).toHaveURL(/\/3dbody\/credits\/?$/);
      await expect(page.getByRole('heading', { name: /Credits & Licensing/i, level: 1 })).toBeVisible();
      await expect(page.getByRole('table').first()).toBeVisible();

      await page.getByRole('navigation', { name: 'Site navigation' }).getByRole('link', { name: 'About' }).click();
      await expect(page).toHaveURL(/\/3dbody\/about\/?$/);
      await expect(page.getByRole('heading', { name: 'Educational-Use Disclaimer', level: 2 })).toBeVisible();

      tracker.assertClean();
    } finally {
      await context.close();
    }
  });

  test('mobile (Pixel 7): bottom sheet opens on selection and drawer/sheet never overlap', async ({
    page,
  }, testInfo) => {
    test.skip(!testInfo.project.name.includes('mobile'), 'Mobile Pixel 7 layout check');
    const tracker = await setupIsolatedPage(page);

    await page.goto('/3dbody/', { waitUntil: 'networkidle' });
    await waitForViewportReady(page);

    const hasHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(hasHorizontalOverflow).toBe(false);

    const toolbar = page.getByRole('banner');
    const systemsButton = toolbar.getByRole('button', { name: 'Systems' });
    const sheetToggle = page.locator('.sheet-toggle');
    const sheetBody = page.locator('#atlas-details-sheet-body');
    const drawer = page.locator('#atlas-nav-drawer');

    // Collapsed by default on clean load
    await expect(systemsButton).toHaveAttribute('aria-expanded', 'false');
    await expect(sheetToggle).toHaveAttribute('aria-expanded', 'false');

    await page.screenshot({
      path: 'test-results/mobile-overview.png',
      fullPage: false,
    });

    // Open Systems drawer and select a structure via mobile search -> drawer closes, bottom sheet opens
    await systemsButton.click();
    await expect(systemsButton).toHaveAttribute('aria-expanded', 'true');
    await expect(sheetToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(sheetBody).toBeHidden();

    await page.screenshot({
      path: 'test-results/mobile-drawer-open.png',
      fullPage: false,
      animations: 'disabled',
    });

    const mobileSearch = page.locator('#atlas-mobile-search-input');
    await mobileSearch.fill('radial artery');
    const radialOption = page
      .locator('[role="option"]')
      .filter({ hasText: 'Radial artery' })
      .filter({ hasText: 'Right' })
      .first();
    await expect(radialOption).toBeVisible();
    await radialOption.click();

    // Selection opens bottom sheet and closes Systems drawer (no overlap)
    await expect(sheetToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(sheetBody).toBeVisible();
    await expect(systemsButton).toHaveAttribute('aria-expanded', 'false');
    await expect(sheetBody.getByRole('heading', { name: 'Radial artery', level: 3 })).toBeVisible();
    await expect(drawer).toHaveAttribute('aria-hidden', 'true');

    await page.waitForTimeout(700);
    await page.screenshot({
      path: 'test-results/mobile-selection-sheet.png',
      fullPage: false,
    });

    // Opening Systems drawer again closes the bottom sheet strictly
    await systemsButton.click();
    await expect(systemsButton).toHaveAttribute('aria-expanded', 'true');
    await expect(sheetToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(sheetBody).toBeHidden();

    tracker.assertClean();
  });

  test('search announces results and keeps the keyboard highlight in view', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'Desktop toolbar search');
    const tracker = await setupIsolatedPage(page);
    await page.goto('/3dbody/', { waitUntil: 'networkidle' });

    const toolbar = page.getByRole('banner');
    const input = toolbar.getByRole('combobox', { name: 'Search anatomical structures' });
    await input.fill('nerve');
    await expect(toolbar.getByRole('status')).toHaveText('Showing the first 12 results');

    for (let i = 1; i <= 12; i += 1) {
      await input.press('ArrowDown');
      const active = page.locator('[role="option"][aria-selected="true"]');
      await expect(active).toHaveCount(1);
      const fullyVisible = await active.evaluate((el) => {
        const list = el.parentElement!.getBoundingClientRect();
        const option = el.getBoundingClientRect();
        return option.top >= list.top - 1 && option.bottom <= list.bottom + 1;
      });
      expect(fullyVisible, `option ${i} is scrolled into view`).toBe(true);
    }

    await input.fill('zzzz');
    await expect(toolbar.getByRole('status')).toHaveText('No matching structures');

    // The label already says what the button does; a pressed state would contradict it.
    const themeButton = toolbar.getByRole('button', { name: /Switch to (dark|light) theme/ });
    await expect(themeButton).not.toHaveAttribute('aria-pressed');
    tracker.assertClean();
  });

  test('mobile details sheet starts at the top when a new structure is selected', async ({
    page,
  }, testInfo) => {
    test.skip(!testInfo.project.name.includes('mobile'), 'Mobile details sheet');
    const tracker = await setupIsolatedPage(page);
    await page.goto('/3dbody/?region=forearm_right&systems=nervous,skeletal', {
      waitUntil: 'networkidle',
    });
    await waitForViewportReady(page);

    const sheetBody = page.locator('#atlas-details-sheet-body');
    const nerve = sheetBody.getByRole('button', { name: 'Median nerve (right)' });
    await expect(nerve).toBeVisible();
    await sheetBody.evaluate((el) => {
      el.scrollTop = 200;
    });
    expect(await sheetBody.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);

    // A direct click, so Playwright does not scroll the list first.
    await nerve.evaluate((el) => (el as HTMLButtonElement).click());
    const heading = sheetBody.getByRole('heading', { name: 'Median nerve', level: 3 });
    await expect(heading).toBeInViewport();
    expect(await sheetBody.evaluate((el) => el.scrollTop)).toBe(0);
    tracker.assertClean();
  });

  test('mobile header opens search and study in one tap', async ({ page }, testInfo) => {
    test.skip(!testInfo.project.name.includes('mobile'), 'Mobile header');
    const tracker = await setupIsolatedPage(page);
    await page.goto('/3dbody/', { waitUntil: 'networkidle' });
    await waitForViewportReady(page);

    const header = page.getByRole('banner');
    const search = header.getByRole('button', { name: 'Search structures' });
    await search.click();
    await expect(page.locator('#atlas-mobile-search-input')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(search).toBeFocused();

    await header.getByRole('button', { name: 'Study' }).click();
    const sheet = page.locator('.atlas-bottom-sheet');
    await expect(sheet).toHaveClass(/is-open/);
    await expect(sheet.locator('.study-mode-tabs').getByText('Quiz')).toBeInViewport();
    await expect(page.locator('.sheet-toggle-label')).toHaveText('Quiz');

    // A question, its answers and the next button fit without scrolling.
    await expect(sheet.locator('.study-option').last()).toBeInViewport({ ratio: 1 });
    await expect(sheet.locator('.study-actions .tool-btn').first()).toBeInViewport({ ratio: 1 });

    // The header has to fit on small phones too.
    for (const width of [360, 412]) {
      await page.setViewportSize({ width, height: 740 });
      const fits = await header.evaluate((el) => {
        const boxes = [...el.querySelectorAll('button, a')]
          .map((x) => x.getBoundingClientRect())
          .filter((b) => b.width > 1)
          .sort((a, b) => a.left - b.left);
        return (
          boxes.every((b) => b.left >= 0 && b.right <= window.innerWidth) &&
          boxes.every((b, i) => i === 0 || b.left >= boxes[i - 1]!.right)
        );
      });
      expect(fits, `header fits at ${width}px`).toBe(true);
    }
    tracker.assertClean();
  });

  test('mobile drawer keeps focus off the page behind it and hands focus on when it closes', async ({
    page,
  }, testInfo) => {
    test.skip(!testInfo.project.name.includes('mobile'), 'Mobile drawer');
    const tracker = await setupIsolatedPage(page);
    await page.goto('/3dbody/', { waitUntil: 'networkidle' });
    await waitForViewportReady(page);

    const trigger = page.getByRole('banner').getByRole('button', { name: 'Systems' });
    const drawer = page.locator('#atlas-nav-drawer');
    const main = page.locator('#main-content');

    await trigger.click();
    await expect(drawer.getByRole('button', { name: 'Close atlas navigation' })).toBeFocused();
    await expect(main).toHaveAttribute('inert');
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(main).not.toHaveAttribute('inert');

    await trigger.click();
    await drawer.getByRole('group', { name: 'Camera views' }).getByRole('button').first().click();
    await expect(trigger).toBeFocused();

    await trigger.click();
    await page.locator('#atlas-mobile-search-input').fill('radial artery');
    await drawer.locator('[role="option"]').first().click();
    await expect(page.locator('.sheet-toggle')).toBeFocused();
    tracker.assertClean();
  });

  test("What's new lists recent additions and opens the region they are in", async ({ page }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const tracker = await setupIsolatedPage(page);
    await page.goto('/3dbody/', { waitUntil: 'networkidle' });
    await waitForViewportReady(page);
    const toolbar = page.getByRole('banner');

    if (isMobile) {
      await toolbar.getByRole('button', { name: 'Systems' }).click();
      const drawer = page.locator('#atlas-nav-drawer');
      await drawer.getByText("What's new", { exact: true }).click();
      await drawer.getByRole('button', { name: 'Show: Head and neck in 3D' }).click();
      await expect(page.locator('.sheet-toggle')).toBeFocused();
    } else {
      const button = toolbar.getByRole('button', { name: "What's new" });
      const panel = page.getByRole('region', { name: "What's new" });
      await expect(panel).toBeHidden();

      await button.click();
      await expect(panel).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(panel).toBeHidden();
      await expect(button).toBeFocused();

      await button.click();
      await page.locator('#main-content').click({ position: { x: 20, y: 400 } });
      await expect(panel).toBeHidden();

      await button.click();
      await panel.getByRole('button', { name: 'Show: Head and neck in 3D' }).click();
      await expect(panel).toBeHidden();
      await expect(button).toBeFocused();
    }
    await expect(page).toHaveURL(/region=head_and_neck/);
    tracker.assertClean();
  });

  test('toolbar controls never overlap at narrow desktop widths', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'Desktop toolbar');
    await setupIsolatedPage(page);
    await page.setViewportSize({ width: 1024, height: 800 });
    await page.goto('/3dbody/');
    await expect(page.getByRole('banner').getByRole('button', { name: "What's new" })).toBeVisible();

    for (const width of [1024, 1139, 1140, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      const overlaps = await page.locator('.atlas-toolbar').evaluate((toolbar) => {
        const controls = [...toolbar.querySelectorAll('input, button, a')]
          .map((el) => ({ name: el.textContent?.trim() || el.id, box: el.getBoundingClientRect() }))
          .filter(({ box }) => box.width > 0)
          .sort((a, b) => a.box.left - b.box.left);
        return controls
          .slice(1)
          .filter(({ box }, i) => box.left < (controls[i]?.box.right ?? 0) - 0.5)
          .map(({ name }) => name);
      });
      expect(overlaps, `overlapping controls at ${width}px`).toEqual([]);
    }
  });

  test('welcome screen covers loading, opens the atlas once per visit, and stays out of shared links', async ({
    page,
  }) => {
    const tracker = await setupIsolatedPage(page, { welcome: true });
    const welcome = page.getByRole('dialog', { name: '3D Body' });
    const begin = welcome.getByRole('button', { name: "Let's begin" });

    // A shared link opens what it points to.
    await page.goto('/3dbody/?region=hand_right');
    await expect(page.locator('main canvas')).toBeVisible();
    await expect(welcome).toBeHidden();

    // The models load while the welcome screen is open.
    await page.goto('/3dbody/');
    await expect(begin).toBeFocused();
    await expect(welcome.getByText('The 3D body is ready.')).toBeVisible({ timeout: 45_000 });
    await expect(welcome).toBeVisible();

    await begin.click();
    await expect(welcome).toBeHidden();
    await expect(page.locator('.viewport-overlay--loading')).toHaveCount(0);

    // Not again after a reload in the same visit.
    await page.goto('/3dbody/', { waitUntil: 'networkidle' });
    await expect(page.locator('main canvas')).toBeVisible();
    await expect(welcome).toBeHidden();
    tracker.assertClean();
  });

  test('welcome pop-up is centered at every width', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'Sets its own sizes');
    await setupIsolatedPage(page, { welcome: true });
    for (const width of [390, 1100, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/3dbody/', { waitUntil: 'domcontentloaded' });
      const box = (await page.getByRole('dialog', { name: '3D Body' }).boundingBox())!;
      expect(Math.abs(box.x + box.width / 2 - width / 2), `left to right at ${width}px`).toBeLessThanOrEqual(1);
      expect(Math.abs(box.y + box.height / 2 - 450), `top to bottom at ${width}px`).toBeLessThanOrEqual(1);
    }
  });

  test('the logo goes home to the default view', async ({ page }) => {
    const tracker = await setupIsolatedPage(page);
    await page.goto('/3dbody/?region=forearm_right&systems=arterial&structure=radial_artery_right', { waitUntil: 'networkidle' });
    await page.getByRole('banner').getByRole('link', { name: '3D Body', exact: true }).click();
    await expect(page).not.toHaveURL(/region=|structure=|arterial/);
    await waitForViewportReady(page);
    await expect(page.getByRole('heading', { name: '3D Body', level: 1 })).toBeVisible();
    await expect(page.locator('.details-structure-name')).toHaveCount(0);
    tracker.assertClean();
  });
});
