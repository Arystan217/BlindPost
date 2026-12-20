import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { PNG } from 'pngjs';
import { createRequire } from 'node:module';
import { bytes } from '../../src/shared/protocol.ts';

const jsQR = createRequire(import.meta.url)('jsqr') as typeof import('jsqr').default;

test('export a real credit, redeem in a separate context, reject reuse and view the protected inbox', async ({ page, browser }) => {
  const failures: string[] = [];
  const watch = (tab: typeof page) => {
    tab.on('pageerror', error => failures.push(error.message));
    tab.on('console', message => {
      if (message.type() === 'error' && !message.text().includes('409 (Conflict)')) failures.push(message.text() + (message.location().url ? ' ' + new URL(message.location().url).pathname : ''));
    });
  };
  watch(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveAccessibleName('Send a question anonymously');
  await expect(page.getByText('Demo mode', { exact: true })).toBeVisible();
  if (process.env.BLINDPOST_SCREENSHOT) await page.screenshot({ path: process.env.BLINDPOST_SCREENSHOT, fullPage: true });
  await page.getByRole('button', { name: /create payment request/i }).click();
  await expect(page.getByText('Awaiting payment', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /claim anonymous credit/i })).toHaveCount(0);

  const qr = page.getByRole('img', { name: 'ZIP-321 payment request QR code' });
  const qrSrc = await qr.getAttribute('src');
  expect(qrSrc).toMatch(/^data:image\/png;base64,/);
  const png = PNG.sync.read(Buffer.from(qrSrc!.split(',')[1], 'base64'));
  const scan = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  expect(scan).not.toBeNull();
  const url = new URL(scan!.data);
  expect(url.protocol).toBe('zcash:');
  expect(url.pathname).toMatch(/^utest1/);
  expect(url.searchParams.get('amount')).toBe('0.001');
  expect(new TextDecoder().decode(bytes(url.searchParams.get('memo')!))).toMatch(/^BP1:[A-Za-z0-9_-]{22}$/);
  await page.reload();
  await expect(qr).toBeVisible();
  await page.getByRole('button', { name: 'Simulate confirmed test payment' }).click();
  await expect(page.getByText('Payment confirmed', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Claim anonymous credit' }).click();
  await expect(page.getByRole('heading', { name: 'Anonymous credit ready' })).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: /Save credit JSON/ }).click();
  const file = await (await download).path();
  const json = await readFile(file);
  const parsed = JSON.parse(json.toString());
  expect(Object.keys(parsed).sort()).toEqual(['keyId', 'preparedMessage', 'signature', 'version']);
  expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  expect(await page.context().cookies()).toEqual([]);

  const senderContext = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: { width: 375, height: 812 } });
  const sender = await senderContext.newPage();
  watch(sender);
  await sender.goto('/redeem');
  await expect(sender.getByRole('heading', { name: 'Send a message.' })).toBeVisible();
  expect(await sender.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await sender.getByLabel('Credit JSON file').setInputFiles({
    name: 'invalid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...parsed, signature: 'A'.repeat(512) })),
  });
  await expect(sender.getByRole('alert')).toContainText('Invalid credit signature');
  await sender.getByLabel('Credit JSON file').setInputFiles({ name: 'blindpost-credit.json', mimeType: 'application/json', buffer: json });
  await expect(sender.getByRole('status')).toContainText('Credit verified');
  const message = 'How should we document a reproducible experiment? <img src=x onerror=alert(1)>';
  await sender.getByLabel('Your message').fill(message);
  const request = sender.waitForRequest('**/api/messages/redeem');
  await sender.getByRole('button', { name: 'Send message' }).click();
  const sent = await request;
  expect(sent.postDataJSON()).toEqual({ credential: parsed, text: message });
  expect(sent.headers().cookie).toBeUndefined();
  await expect(sender.getByRole('status')).toContainText('Message sent');
  await sender.getByRole('link', { name: 'Send with another credit' }).click();
  await sender.getByLabel('Credit JSON file').setInputFiles({ name: 'blindpost-credit.json', mimeType: 'application/json', buffer: json });
  await expect(sender.getByRole('status')).toContainText('Credit verified');
  await sender.getByLabel('Your message').fill('Try this credit again');
  await sender.getByRole('button', { name: 'Send message' }).click();
  await expect(sender.getByRole('alert')).toContainText('already been used');
  expect(await senderContext.cookies()).toEqual([]);

  const operator = await senderContext.newPage();
  watch(operator);
  await operator.goto('/inbox');
  await expect(operator.getByRole('heading', { name: 'Sign in to the inbox' })).toBeVisible();
  await operator.getByLabel('Operator secret').fill('e2e-operator-only-fixture-secret');
  await operator.getByRole('button', { name: 'Open inbox' }).click();
  await expect(operator.getByText('Anonymous sender', { exact: true })).toBeVisible();
  await expect(operator.getByText(message, { exact: true })).toBeVisible();
  await expect(operator.getByText('✓ Valid credit')).toBeVisible();
  await expect(operator.locator('article img')).toHaveCount(0);
  await expect(operator.getByText('Try this credit again')).toHaveCount(0);
  expect(failures).toEqual([]);
  await senderContext.close();
});
