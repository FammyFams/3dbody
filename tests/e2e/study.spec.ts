import { expect, test, type Page } from '@playwright/test';
import { setupIsolatedPage, waitForViewportReady } from './helpers';

const FOREARM = '/3dbody/?region=forearm_right&systems=nervous,skeletal,muscular';
const STORAGE_TIMEOUT = 10_000;

/** The one visible study surface: right sidebar on desktop, bottom sheet on mobile. */
async function openStudyArea(page: Page, isMobile: boolean) {
  if (!isMobile) return page.getByRole('complementary', { name: 'Structure details' });
  const toggle = page.locator('.sheet-toggle');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  return page.locator('.sheet-body');
}

test.describe('Study modes, bookmarks and saved progress', () => {
  test('quiz runs to a score with explanations and citations, and history survives reload', async ({
    page,
  }, testInfo) => {
    test.slow();
    const isMobile = testInfo.project.name.includes('mobile');
    const tracker = await setupIsolatedPage(page);
    await page.goto(FOREARM, { waitUntil: 'networkidle' });
    await waitForViewportReady(page);

    const area = await openStudyArea(page, isMobile);
    await area.getByRole('radio', { name: 'Quiz' }).click();

    // Exactly one session may exist, otherwise two quizzes fight over the 3D selection.
    await expect(page.locator('.study-panel')).toHaveCount(1);
    const progressLine = area.locator('.study-panel .study-progress-line');
    await expect(progressLine).toContainText('Question 1 of ');
    const total = Number((await progressLine.textContent())?.match(/of (\d+)/)?.[1]);
    expect(total).toBeGreaterThan(0);

    for (let i = 1; i <= total; i += 1) {
      await expect(progressLine).toContainText(`Question ${i} of ${total}`);
      const next = area.getByRole('button', { name: i === total ? 'See score' : 'Next question' });
      await expect(next).toBeDisabled();
      await area.locator('.study-option').first().click();
      await expect(area.locator('.study-why')).toContainText('Why:');
      await expect(area.locator('.study-option.is-correct')).toHaveCount(1);
      expect(await area.locator('.study-feedback .study-sources li').count()).toBeGreaterThan(0);
      if (i === 1) {
        await page.screenshot({ path: `test-results/${isMobile ? 'mobile' : 'desktop'}-quiz.png` });
      }
      await next.click();
    }

    const scoreText = await area.locator('.study-score').textContent();
    const score = scoreText?.match(/(\d+) \/ (\d+)/);
    expect(Number(score?.[2])).toBe(total);

    // Focus follows the content when the pressed button disappears.
    await expect(area.locator('.study-score')).toBeFocused();
    await area.getByRole('button', { name: 'New quiz' }).click();
    await expect(progressLine).toContainText('Question 1 of ');
    await expect(area.locator('.study-prompt')).toBeFocused();

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('.atlas-sidebar--left')).toContainText(
      `last quiz ${score?.[1]}/${total}`,
      { timeout: STORAGE_TIMEOUT },
    );
    tracker.assertClean();
  });

  test('a clinical question keeps its answer hidden in 3D until the student picks', async ({ page }, testInfo) => {
    test.slow();
    const isMobile = testInfo.project.name.includes('mobile');
    await setupIsolatedPage(page);
    await page.goto('/3dbody/?region=hand_right&systems=nervous,skeletal,muscular', { waitUntil: 'networkidle' });
    await waitForViewportReady(page);
    const area = await openStudyArea(page, isMobile);
    await area.getByRole('radio', { name: 'Quiz' }).click();

    const clinical = area.locator('.study-question[data-kind="clinical"]');
    const selectedLabel = page.locator('.viewport-label--selected');
    // Every quiz of the hand has some clinical questions; the order is random.
    for (let i = 0; i < 10 && (await clinical.count()) === 0; i += 1) {
      await area.locator('.study-option').first().click();
      await area.getByRole('button', { name: 'Next question' }).click();
    }
    await expect(clinical).toHaveCount(1);
    await expect(selectedLabel).toHaveCount(0);
    await page.screenshot({ path: `test-results/${isMobile ? 'mobile' : 'desktop'}-clinical-before.png` });

    await area.locator('.study-option').first().click();
    await expect(selectedLabel).toHaveCount(1);
    const answer = (await area.locator('.study-option.is-correct').textContent())?.split(' — ')[0]?.trim() ?? '';
    await expect(selectedLabel).toContainText(answer);
    expect(await area.locator('.study-feedback .study-sources li').count()).toBeGreaterThan(0);
    await page.screenshot({ path: `test-results/${isMobile ? 'mobile' : 'desktop'}-clinical-after.png` });
  });

  test('identify hides every on-screen name of the highlighted structure until answered', async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const tracker = await setupIsolatedPage(page);
    await page.goto(FOREARM, { waitUntil: 'networkidle' });
    await waitForViewportReady(page);

    const area = await openStudyArea(page, isMobile);
    await area.getByRole('radio', { name: 'Identify' }).click();
    await expect(area.locator('.study-option')).toHaveCount(4);
    await expect(page.locator('.viewport-label')).toHaveCount(0);
    await expect(page).not.toHaveURL(/structure=/);
    if (isMobile) await expect(page.locator('.sheet-toggle-summary')).toHaveText('Right Forearm');
    await page.screenshot({ path: `test-results/${isMobile ? 'mobile' : 'desktop'}-identify.png` });

    await area.locator('.study-option').first().click();
    await expect(area.locator('.study-option.is-correct')).toHaveCount(1);

    // Leaving through "Show in atlas" opens that structure in Explore.
    await area.getByRole('button', { name: 'Show in atlas' }).click();
    await expect(area.getByRole('radio', { name: 'Explore' })).toBeChecked();
    await expect(page).toHaveURL(/structure=/);
    await expect(area.locator('.details-structure-name')).toBeVisible();
    tracker.assertClean();
  });

  test('flashcards reveal sourced facts and move on after a self-rating', async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name.includes('mobile');
    const tracker = await setupIsolatedPage(page);
    await page.goto(FOREARM, { waitUntil: 'networkidle' });
    await waitForViewportReady(page);

    const area = await openStudyArea(page, isMobile);
    await area.getByRole('radio', { name: 'Flashcards' }).click();
    const progressLine = area.locator('.study-panel .study-progress-line');
    await expect(progressLine).toContainText('Card 1 of ');
    await expect(area.locator('.study-card-back')).toHaveCount(0);
    await area.getByRole('button', { name: 'Reveal answer' }).click();
    await expect(area.locator('.study-card-back')).toBeVisible();
    expect(await area.locator('.study-card-back .study-sources li').count()).toBeGreaterThan(0);
    await page.screenshot({ path: `test-results/${isMobile ? 'mobile' : 'desktop'}-flashcard.png` });
    await area.getByRole('button', { name: 'Knew it' }).click();
    await expect(progressLine).toContainText('Card 2 of ');
    await expect(area.locator('.study-card-back')).toHaveCount(0);
    tracker.assertClean();
  });

  test('a bookmark persists after reload and reopens its structure from My study', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'Desktop sidebar flow');
    const tracker = await setupIsolatedPage(page);
    await page.goto('/3dbody/?structure=radius_right', { waitUntil: 'networkidle' });
    await waitForViewportReady(page);

    const details = page.getByRole('complementary', { name: 'Structure details' });
    await details.getByRole('button', { name: 'Bookmark', exact: true }).click();
    await expect(details.getByRole('button', { name: 'Bookmarked' })).toHaveAttribute('aria-pressed', 'true');

    await page.goto('/3dbody/', { waitUntil: 'networkidle' });
    await waitForViewportReady(page);
    const myStudy = page.getByRole('region', { name: 'My study' });
    await myStudy.getByRole('button', { name: 'Radius (right)' }).first().click();
    await expect(details.locator('.details-structure-name')).toHaveText('Radius');
    await expect(details.getByRole('button', { name: 'Bookmarked' })).toBeVisible();
    await expect(page).toHaveURL(/structure=radius_right/);
    await page.screenshot({ path: 'test-results/desktop-bookmark.png' });
    tracker.assertClean();
  });

  test('keyboard focus is never lost while answering, advancing or flipping cards', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name.includes('mobile'), 'Keyboard flow');
    const tracker = await setupIsolatedPage(page);
    await page.goto(FOREARM, { waitUntil: 'networkidle' });
    await waitForViewportReady(page);
    const area = await openStudyArea(page, false);

    await area.getByRole('radio', { name: 'Explore' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(area.getByRole('radio', { name: 'Identify' })).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(area.getByRole('radio', { name: 'Quiz' })).toBeFocused();

    const option = area.locator('.study-option').first();
    await option.focus();
    await page.keyboard.press('Enter');
    await expect(area.getByRole('status')).toContainText(/Correct|Not quite/);
    await expect(option).toBeFocused();

    // A second press must not change the recorded answer.
    const before = await area.locator('.study-options').innerText();
    await area.locator('.study-option').nth(1).focus();
    await page.keyboard.press('Enter');
    expect(await area.locator('.study-options').innerText()).toBe(before);

    await area.getByRole('button', { name: 'Next question' }).focus();
    await page.keyboard.press('Enter');
    await expect(area.locator('.study-panel .study-progress-line')).toContainText('Question 2 of ');
    await expect(area.locator('.study-prompt')).toBeFocused();

    await area.getByRole('radio', { name: 'Flashcards' }).click();
    await area.getByRole('button', { name: 'Reveal answer' }).focus();
    await page.keyboard.press('Enter');
    await expect(area.getByRole('group', { name: 'Flashcard answer' })).toBeFocused();
    await area.getByRole('button', { name: 'Knew it' }).focus();
    await page.keyboard.press('Enter');
    await expect(area.getByRole('group', { name: 'Flashcard', exact: true })).toBeFocused();
    tracker.assertClean();
  });
});
