import { expect, test } from '@playwright/test';

test('home renders stories in Hebrew, right to left', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.locator('html')).toHaveAttribute('lang', 'he');
  await expect(page.locator('.lead h1')).toContainText('טהרן');
  await expect(page.locator('.row').first()).toBeVisible();
  await expect(page.locator('.blind-card')).toContainText('סקר מנדטים');
});

test('a story page opens from the home page', async ({ page }) => {
  await page.goto('/');
  await page.locator('.lead h1 a').click();
  await expect(page).toHaveURL(/\/story\//);
  await expect(page.locator('h1')).toContainText('טהרן');
  await expect(page.locator('.summary li').first()).toContainText('חיל האוויר');
  await expect(page.locator('.covbox')).toBeVisible();
});

test('the spectrum is spatial: the left column sits physically left even in RTL', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'columns stack on phones');
  await page.goto('/story/e2e-lead');
  const cols = page.locator('.cols .col');
  await expect(cols).toHaveCount(3);
  const left = await cols.filter({ hasText: 'שמאל' }).boundingBox();
  const right = await cols.filter({ hasText: 'ימין' }).boundingBox();
  expect(left && right && left.x < right.x).toBe(true);
});

test('a story without a summary shows the pending state', async ({ page }) => {
  await page.goto('/story/e2e-plain');
  await expect(page.locator('.pending')).toBeVisible();
});

test('unknown stories 404', async ({ page }) => {
  const res = await page.goto('/story/does-not-exist');
  expect(res?.status()).toBe(404);
});

test('topic, blindspot and search pages list stories', async ({ page }) => {
  await page.goto('/topic/economy');
  await expect(page.locator('.row')).toContainText(['רשות התחרות']);
  await page.goto('/blindspot');
  await expect(page.locator('.row')).toContainText(['סקר מנדטים']);
  await page.goto('/search?q=' + encodeURIComponent('טהרן'));
  await expect(page.locator('.row').first()).toContainText('טהרן');
});
