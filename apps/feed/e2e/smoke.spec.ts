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
  await expect(page.locator('.daily-blind')).toContainText('סקר מנדטים');
  await expect(page.locator('.daily-blind a[href^="https://wa.me/"]')).toBeVisible();
  await page.goto('/search?q=' + encodeURIComponent('טהרן'));
  await expect(page.locator('.row').first()).toContainText('טהרן');
});

test('mivzakim, sources, methodology and status render', async ({ page }) => {
  await page.goto('/mivzakim');
  await expect(page.locator('.flash')).toContainText(['אזעקות בגליל העליון']);
  await page.goto('/sources');
  await expect(page.locator('.table').first()).toContainText('הארץ');
  await page.goto('/methodology');
  await expect(page.locator('.stat .v').first()).toHaveText(/^0\.\d\d$/);
  await page.goto('/status');
  await expect(page.locator('.run-line')).toContainText('תקין');
  await expect(page.locator('.stat .v').first()).toHaveText('37');
});

test('health is 200 with a fresh run; revalidate refuses unsigned calls', async ({ request }) => {
  const health = await request.get('/api/health');
  expect(health.status()).toBe(200);
  expect((await health.json()).db).toBe('up');
  const unsigned = await request.post('/api/revalidate', { data: { ts: Math.floor(Date.now() / 1000) } });
  expect([401, 503]).toContain(unsigned.status());
});

test('revalidate accepts a correctly signed call', async ({ request }) => {
  const secret = process.env.REVALIDATE_SECRET;
  test.skip(!secret, 'REVALIDATE_SECRET not set');
  const { createHmac, randomUUID } = await import('node:crypto');
  // Unique per call: desktop and mobile projects run this in the same second, and a repeat is a replay.
  const body = JSON.stringify({ ts: Math.floor(Date.now() / 1000), nonce: randomUUID() });
  const sig = `sha256=${createHmac('sha256', secret as string)
    .update(body)
    .digest('hex')}`;
  const res = await request.post('/api/revalidate', {
    data: body,
    headers: { 'content-type': 'application/json', 'x-zaviot-signature': sig },
  });
  expect(res.status()).toBe(200);
  const again = await request.post('/api/revalidate', {
    data: body,
    headers: { 'content-type': 'application/json', 'x-zaviot-signature': sig },
  });
  expect(again.status()).toBe(409);
});

test('the archive lists days and opens a day edition', async ({ page }) => {
  await page.goto('/archive');
  await expect(page.locator('.day-row').first()).toBeVisible();
  await page.locator('.day-row').first().click();
  await expect(page).toHaveURL(/\/archive\/\d{4}-\d{2}-\d{2}$/);
  await expect(page.locator('.lead h1')).toBeVisible();
  const bad = await page.goto('/archive/2026-02-30');
  expect(bad?.status()).toBe(404);
});

test('an outlet page opens from the sources table', async ({ page }) => {
  await page.goto('/sources');
  await page.locator('.table a.outlet-link', { hasText: 'הארץ' }).first().click();
  await expect(page).toHaveURL(/\/source\/haaretz$/);
  await expect(page.locator('h1')).toHaveText('הארץ');
  await expect(page.locator('.stat-grid')).toBeVisible();
  const bad = await page.goto('/source/not-an-outlet');
  expect(bad?.status()).toBe(404);
});

test('findable and installable: sitemap, robots, manifest, structured data', async ({ request, page }) => {
  const sitemap = await request.get('/sitemap.xml');
  expect(sitemap.status()).toBe(200);
  expect(await sitemap.text()).toContain('/story/e2e-lead');
  expect(await (await request.get('/robots.txt')).text()).toContain('Sitemap:');
  const manifest = await (await request.get('/manifest.webmanifest')).json();
  expect(manifest.dir).toBe('rtl');
  expect(manifest.icons.length).toBeGreaterThan(1);
  await page.goto('/story/e2e-lead');
  const ld = JSON.parse(
    (await page.locator('script[type="application/ld+json"]').first().textContent()) ?? '{}',
  );
  expect(ld['@type']).toBe('NewsArticle');
});

test('share cards render as PNG (story and daily blindspot)', async ({ request }) => {
  for (const path of ['/story/e2e-lead/opengraph-image', '/blindspot/opengraph-image', '/opengraph-image']) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(200);
    expect(res.headers()['content-type']).toContain('image/png');
  }
});

test('a story page leads on: the day edition and more stories', async ({ page }) => {
  await page.goto('/story/e2e-lead');
  const day = page.locator('.next-links a[href^="/archive/"]');
  await expect(day).toBeVisible();
  await day.click();
  await expect(page).toHaveURL(/\/archive\/\d{4}-\d{2}-\d{2}$/);
});

test('no page scrolls sideways on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ['/', '/story/e2e-lead', '/archive', '/blindspot', '/sources']) {
    await page.goto(path);
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(sideways, path).toBeLessThanOrEqual(0);
  }
});
