import { expect, test } from '@playwright/test';
import { analyzeCanvasPng, setupIsolatedPage, waitForViewportReady } from './helpers';

test.describe('3D Body WebGL viewer, labels, picking, and visibility tools', () => {
  test('renders real anatomy on the WebGL canvas with non-background pixels', async ({
    page,
  }, testInfo) => {
    const tracker = await setupIsolatedPage(page);

    await page.goto('/3dbody/?region=forearm_right&systems=skeletal,muscular', {
      waitUntil: 'networkidle',
    });
    await waitForViewportReady(page, 900);

    const canvas = page.locator('main canvas');
    const png = await canvas.screenshot();
    const analysis = analyzeCanvasPng(png);

    // Must render substantial visible 3D anatomy (well above background / faint grid noise)
    expect(
      analysis.nonBackgroundRatio,
      `Expected > 3% non-background canvas pixels, got ${(analysis.nonBackgroundRatio * 100).toFixed(2)}%`,
    ).toBeGreaterThan(0.03);

    const isMobile = testInfo.project.name.includes('mobile');
    await page.screenshot({
      path: isMobile
        ? 'test-results/mobile-forearm-render.png'
        : 'test-results/desktop-forearm-render.png',
      fullPage: false,
    });

    tracker.assertClean();
  });

  test('3D structure label stays compact screen-space pill across zoom levels without covering anatomy', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'Desktop zoom & label regression test');
    const tracker = await setupIsolatedPage(page);

    await page.goto(
      '/3dbody/?region=forearm_right&systems=arterial,muscular&structure=radial_artery_right',
      { waitUntil: 'networkidle' },
    );
    await waitForViewportReady(page, 900);

    const selectedLabel = page.locator('.viewport-label--selected');
    await expect(selectedLabel).toBeVisible({ timeout: 10_000 });
    await expect(selectedLabel).toContainText('Radial artery (right)');

    const checkLabelCompact = async (stage: string) => {
      const box = await selectedLabel.boundingBox();
      expect(box, `Expected label boundingBox at ${stage}`).not.toBeNull();
      if (box) {
        expect(box.height, `Label height too large at ${stage}: ${box.height}px`).toBeGreaterThan(14);
        expect(box.height, `Label height too large at ${stage}: ${box.height}px`).toBeLessThan(44);
        expect(box.width, `Label width too large at ${stage}: ${box.width}px`).toBeLessThan(300);
      }
      const fontSize = await selectedLabel.evaluate((el) =>
        Number.parseFloat(window.getComputedStyle(el).fontSize),
      );
      expect(fontSize).toBeGreaterThanOrEqual(11);
      expect(fontSize).toBeLessThanOrEqual(14);
    };

    await checkLabelCompact('default focus');
    await page.screenshot({
      path: 'test-results/desktop-radial-artery-focus.png',
      fullPage: false,
    });

    // Zoom in closely via mouse wheel at canvas center
    const canvas = page.locator('main canvas');
    const canvasBox = await canvas.boundingBox();
    expect(canvasBox).not.toBeNull();
    if (canvasBox) {
      await page.mouse.move(
        canvasBox.x + canvasBox.width / 2,
        canvasBox.y + canvasBox.height / 2,
      );
      for (let i = 0; i < 6; i += 1) {
        await page.mouse.wheel(0, -180);
        await page.waitForTimeout(60);
      }
      await page.waitForTimeout(300);
    }

    await checkLabelCompact('zoomed in');
    await page.screenshot({
      path: 'test-results/desktop-radial-artery-zoom-in.png',
      fullPage: false,
    });

    // Zoom out via mouse wheel
    if (canvasBox) {
      for (let i = 0; i < 12; i += 1) {
        await page.mouse.wheel(0, 220);
        await page.waitForTimeout(60);
      }
      await page.waitForTimeout(300);
    }

    await checkLabelCompact('zoomed out');
    await page.screenshot({
      path: 'test-results/desktop-radial-artery-zoom-out.png',
      fullPage: false,
    });

    // Also verify dark theme readability on real anatomy
    const themeBtn = page.getByRole('banner').getByRole('button', { name: /Switch to dark theme/i });
    await themeBtn.click();
    await page.waitForTimeout(250);
    await page.screenshot({
      path: 'test-results/desktop-radial-artery-dark.png',
      fullPage: false,
    });

    tracker.assertClean();
  });

  test('click-to-select picks centered anatomy and pointer drag (>20px) does not change selection', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'Desktop mouse picking test');
    const tracker = await setupIsolatedPage(page);

    // Focus Humerus (right) via URL so camera centers solidly on the bone
    await page.goto('/3dbody/?systems=skeletal&structure=humerus_right', {
      waitUntil: 'networkidle',
    });
    await waitForViewportReady(page, 900);

    const rightDetails = page.getByRole('complementary', { name: 'Structure details' });
    await expect(rightDetails.getByRole('heading', { name: 'Humerus', level: 3 })).toBeVisible();
    await expect(page.locator('.viewport-label--selected')).toBeVisible({ timeout: 10_000 });

    const canvas = page.locator('main canvas');
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    if (!box) return;

    // Click empty background corner to clear selection without moving the camera
    await page.mouse.click(box.x + 24, box.y + 24);
    await expect(rightDetails.getByText('Select a structure or region')).toBeVisible();

    // Click canvas center -> selects the centered structure (real structure name appears in Details)
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.click(cx, cy);

    const heading = rightDetails.locator('.details-structure-name');
    await expect(heading).toBeVisible({ timeout: 5_000 });
    const pickedName = (await heading.textContent())?.trim() ?? '';
    expect(pickedName.length).toBeGreaterThan(2);
    await expect(page).toHaveURL(/structure=/);
    const urlAfterClick = page.url();

    // Drag across the canvas (> 20 px) -> orbits without changing selection
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.mouse.move(cx + 90, cy + 35, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(300);

    await expect(heading).toHaveText(pickedName);
    expect(page.url()).toBe(urlAfterClick);

    tracker.assertClean();
  });

  test('Hide selected, Restore all, and Isolate selected update UI state and status text', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'Desktop tools workflow');
    const tracker = await setupIsolatedPage(page);

    await page.goto(
      '/3dbody/?region=forearm_right&systems=arterial&structure=radial_artery_right',
      { waitUntil: 'networkidle' },
    );
    await waitForViewportReady(page, 900);

    const leftNav = page.getByRole('complementary', { name: 'Atlas navigation' });
    const rightDetails = page.getByRole('complementary', { name: 'Structure details' });
    const hideBtn = leftNav.getByRole('button', { name: 'Hide selected' });
    const isolateBtn = leftNav.getByRole('button', { name: 'Isolate selected' });
    const restoreBtn = leftNav.getByRole('button', { name: 'Restore all' });

    await expect(rightDetails.getByRole('heading', { name: 'Radial artery', level: 3 })).toBeVisible();
    await expect(hideBtn).toBeEnabled();
    await expect(isolateBtn).toBeEnabled();
    await expect(restoreBtn).toBeDisabled();

    // Isolate selected -> keeps selection, shows "isolated (1)", enables Restore all
    await isolateBtn.click();
    await expect(leftNav.getByText('isolated (1)')).toBeVisible();
    await expect(restoreBtn).toBeEnabled();
    await expect(rightDetails.getByRole('heading', { name: 'Radial artery', level: 3 })).toBeVisible();

    // Restore all -> clears isolation
    await restoreBtn.click();
    await expect(restoreBtn).toBeDisabled();
    await expect(leftNav.getByText('isolated (1)')).toHaveCount(0);

    // Hide selected -> clears selection back to region list, shows "1 hidden", enables Restore all
    await hideBtn.click();
    await expect(leftNav.getByText('1 hidden')).toBeVisible();
    await expect(restoreBtn).toBeEnabled();
    await expect(hideBtn).toBeDisabled();
    await expect(rightDetails.getByRole('heading', { name: 'Right Forearm', level: 3 })).toBeVisible();
    await expect(rightDetails.getByRole('button', { name: 'Radial artery (right)' })).toBeVisible();

    // Restore all -> clears hidden state
    await restoreBtn.click();
    await expect(restoreBtn).toBeDisabled();
    await expect(leftNav.getByText('1 hidden')).toHaveCount(0);

    tracker.assertClean();
  });

  test('labels of related structures never overlap each other', async ({ page }, testInfo) => {
    const tracker = await setupIsolatedPage(page);
    await page.goto(
      '/3dbody/?region=forearm_right&systems=nervous,skeletal,muscular&structure=deep_branch_of_radial_nerve_right',
      { waitUntil: 'networkidle' },
    );
    await waitForViewportReady(page, 900);
    await expect(page.locator('.viewport-label--selected')).toBeInViewport();

    const readBoxes = () =>
      page.locator('.viewport-label').evaluateAll((els) =>
        els
          .map((el) => ({ text: el.textContent ?? '', rect: el.getBoundingClientRect() }))
          .filter(({ rect }) => rect.right > 0 && rect.bottom > 0)
          .map(({ text, rect }) => ({ text, l: rect.left, r: rect.right, t: rect.top, b: rect.bottom })),
      );
    // On a busy computer the camera may still be moving, with only some labels placed.
    await expect.poll(async () => (await readBoxes()).length).toBeGreaterThan(1);
    const boxes = await readBoxes();
    boxes.forEach((a, i) => {
      for (const b of boxes.slice(i + 1)) {
        const apart = a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t;
        expect(apart, `"${a.text}" overlaps "${b.text}"`).toBe(true);
      }
    });
    const isMobile = testInfo.project.name.includes('mobile');
    await page.screenshot({ path: `test-results/${isMobile ? 'mobile' : 'desktop'}-labels.png` });
    tracker.assertClean();
  });

  test('Pick region selects the thorax when the chest is clicked', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'Desktop toolbar');
    const tracker = await setupIsolatedPage(page);
    await page.goto('/3dbody/', { waitUntil: 'networkidle' });
    await waitForViewportReady(page);

    await page.getByRole('button', { name: 'Pick region' }).click();
    const box = (await page.locator('#main-content').boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.33);
    await expect(page).toHaveURL(/region=thorax/);
    tracker.assertClean();
  });
});
