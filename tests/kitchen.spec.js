/* 廚房端的自動測試：對應驗收情境 AC-07、AC-08、AC-12。 */
const { test, expect } = require('@playwright/test');
const { countRows, readOrder, createOrder, advance, MENU } = require('./helpers');

const POLL_WAIT = 6500; // 每 5 秒查一次，再加上連資料庫的時間

// 廚房頁上某一筆訂單的卡片
const card = (page, id) => page.locator(`[data-order="${id}"]`);

test.describe('AC-07 新訂單出現在廚房頁', () => {
  test('AC-07-1 客人送出後，廚房 5 秒內看到', async ({ page, request }) => {
    await page.goto('/kitchen.html');
    await expect(page.locator('#todoCount')).toHaveText(/張$/);
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);

    const c = card(page, order.id);
    await expect(c).toBeVisible({ timeout: POLL_WAIT });
    await expect(page.locator('#todo').locator(`[data-order="${order.id}"]`)).toHaveCount(1);
    await expect(c.locator('.table')).toHaveText('3 號桌');
    await expect(c.locator('.badge')).toHaveText('待接單');
    await expect(c.locator('li')).toHaveText(['牛肉麵×1']);
    await expect(c.locator('.time')).toHaveText(new RegExp(`^#${order.id}・\\d{2}:\\d{2} 送出$`));
    await expect(c.getByRole('button', { name: '接單' })).toBeVisible();
  });

  test('AC-07-2 多筆訂單依送出時間排列', async ({ page, request }) => {
    const a = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    const b = await createOrder(request, 8, [{ menuItemId: MENU.紅茶, qty: 1 }]);
    const c = await createOrder(request, 5, [{ menuItemId: MENU.滷肉飯, qty: 1 }]);
    await page.goto('/kitchen.html');
    await expect(card(page, c.id)).toBeVisible();

    const ids = (await page.locator('#todo [data-order]').evaluateAll((els) => els.map((e) => Number(e.dataset.order))));
    expect(ids.indexOf(a.id)).toBeLessThan(ids.indexOf(b.id));
    expect(ids.indexOf(b.id)).toBeLessThan(ids.indexOf(c.id));
    await expect(page.locator('#todoCount')).toHaveText(`${ids.length} 張`);
  });

  test('AC-07-3、AC-08-2 沒有任何訂單時的空畫面', async ({ page }) => {
    await page.route('**/api/kitchen/orders', (route) => route.fulfill({ json: { active: [], done: [] } }));
    await page.goto('/kitchen.html');
    await expect(page.getByText('目前沒有待處理的訂單')).toBeVisible();
    await expect(page.locator('#todoCount')).toHaveText('0 張');
    await expect(page.getByText('還沒有已完成的訂單')).toBeVisible();
  });

  test('AC-07-4 廚房頁查詢時網路中斷', async ({ page, request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await page.goto('/kitchen.html');
    await expect(card(page, order.id)).toBeVisible();

    await page.route('**/api/kitchen/orders', (route) => route.abort());
    await expect(page.locator('#offline')).toBeVisible({ timeout: POLL_WAIT });
    await expect(page.locator('#offline')).toHaveText('連線中斷，重新連線中');
    await expect(card(page, order.id)).toBeVisible();

    await page.unroute('**/api/kitchen/orders');
    await expect(page.locator('#offline')).toBeHidden({ timeout: POLL_WAIT });
  });
});

test.describe('AC-08 已完成的訂單移到已完成區', () => {
  test('AC-08-1 按「接單」再按「已送餐」', async ({ page, request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await page.goto('/kitchen.html');
    const c = card(page, order.id);
    await c.getByRole('button', { name: '接單' }).click();
    await expect(c.locator('.badge')).toHaveText('準備中');
    await c.getByRole('button', { name: '已送餐' }).click();

    const done = page.locator('#done').locator(`[data-order="${order.id}"]`);
    await expect(done).toBeVisible();
    await expect(page.locator('#todo').locator(`[data-order="${order.id}"]`)).toHaveCount(0);
    await expect(done.locator('.badge')).toHaveText('已完成');
    await expect(done.locator('button')).toHaveCount(0);
  });

  test('AC-08-3 兩台平板同時對同一筆按「接單」', async ({ browser, request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    await pageA.goto('/kitchen.html');
    await pageB.goto('/kitchen.html');
    await expect(card(pageB, order.id).locator('.badge')).toHaveText('待接單');

    // 讓平板乙暫時停在舊畫面，模擬它還沒查到最新清單
    const snapshot = await (await request.get('/api/kitchen/orders')).json();
    let freeze = true;
    await pageB.route('**/api/kitchen/orders', (route) => (freeze ? route.fulfill({ json: snapshot }) : route.continue()));

    await card(pageA, order.id).getByRole('button', { name: '接單' }).click();
    await expect(card(pageA, order.id).locator('.badge')).toHaveText('準備中');
    const acceptedAt = (await readOrder(order.id)).accepted_at;
    const before = await countRows();

    freeze = false;
    await card(pageB, order.id).getByRole('button', { name: '接單' }).click();
    await expect(card(pageB, order.id).locator('.msg')).toHaveText('這筆訂單已經接單');
    await expect(card(pageB, order.id).locator('.badge')).toHaveText('準備中');

    const saved = await readOrder(order.id);
    expect(saved.status).toBe('preparing');
    expect(saved.accepted_at).toBe(acceptedAt);
    expect(await countRows()).toEqual(before);
    await ctxA.close();
    await ctxB.close();
  });

  test('AC-08-4 按「接單」時連不上後端', async ({ page, request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await page.goto('/kitchen.html');
    const c = card(page, order.id);
    await expect(c).toBeVisible();

    await page.route(`**/api/orders/${order.id}/status`, (route) => route.abort());
    await c.getByRole('button', { name: '接單' }).click();
    await expect(c.locator('.msg')).toHaveText('更新失敗，請再試一次');
    await expect(c.locator('.badge')).toHaveText('待接單');
    await expect(c.getByRole('button', { name: '接單' })).toBeEnabled();
    expect((await readOrder(order.id)).status).toBe('pending');
  });
});

test.describe('AC-12 廚房可以退回訂單，客人頁顯示原因', () => {
  test('AC-12-1 待接單的訂單被退回', async ({ browser, request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    const ctx = await browser.newContext();
    const customer = await ctx.newPage();
    const kitchen = await ctx.newPage();
    await customer.goto(`/status.html?id=${order.id}`);
    await expect(customer.locator('#statusBadge')).toHaveText('待接單');

    await kitchen.goto('/kitchen.html');
    await card(kitchen, order.id).getByRole('button', { name: '退回' }).click();
    await expect(kitchen.locator('#returnDialog')).toBeVisible();
    await kitchen.locator('#returnReason').fill('牛肉麵賣完了');
    await kitchen.getByRole('button', { name: '確認退回' }).click();

    const done = kitchen.locator('#done').locator(`[data-order="${order.id}"]`);
    await expect(done).toBeVisible();
    await expect(done.locator('.badge')).toHaveText('已退回');
    await expect(done.locator('.reason')).toHaveText('退回原因：牛肉麵賣完了');
    await expect(done.locator('button')).toHaveCount(0);

    await expect(customer.locator('#statusBadge')).toHaveText('已退回', { timeout: POLL_WAIT });
    await expect(customer.locator('#statusText')).toHaveText('訂單已退回：牛肉麵賣完了。請洽店員。');
    await expect(customer.getByRole('link', { name: '再點一張' })).toBeVisible();

    let calls = 0;
    customer.on('request', (req) => { if (req.url().includes(`/api/orders/${order.id}`)) calls++; });
    await customer.waitForTimeout(6000);
    expect(calls).toBe(0);

    const saved = await readOrder(order.id);
    expect(saved.status).toBe('returned');
    expect(saved.return_reason).toBe('牛肉麵賣完了');
    expect(saved.returned_at).toBeTruthy();
    await ctx.close();
  });

  test('AC-12-2 準備中的訂單也能退回', async ({ browser, request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await advance(request, order.id, 'preparing');
    const ctx = await browser.newContext();
    const customer = await ctx.newPage();
    const kitchen = await ctx.newPage();
    await customer.goto(`/status.html?id=${order.id}`);
    await expect(customer.locator('#statusBadge')).toHaveText('準備中');

    await kitchen.goto('/kitchen.html');
    await card(kitchen, order.id).getByRole('button', { name: '退回' }).click();
    await kitchen.locator('#returnReason').fill('瓦斯沒了');
    await kitchen.getByRole('button', { name: '確認退回' }).click();

    await expect(customer.locator('#statusText')).toHaveText('訂單已退回：瓦斯沒了。請洽店員。', { timeout: POLL_WAIT });
    expect((await readOrder(order.id)).status).toBe('returned');
    await ctx.close();
  });

  test('AC-12-3 沒填原因不能退回', async ({ page, request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    const before = await countRows();
    await page.goto('/kitchen.html');
    await card(page, order.id).getByRole('button', { name: '退回' }).click();

    await page.getByRole('button', { name: '確認退回' }).click();
    await expect(page.locator('#returnErr')).toHaveText('請填寫退回原因');
    await expect(page.locator('#returnErr')).toBeVisible();
    await expect(page.locator('#returnDialog')).toBeVisible();

    await page.locator('#returnReason').fill('   ');
    await page.getByRole('button', { name: '確認退回' }).click();
    await expect(page.locator('#returnErr')).toBeVisible();
    await expect(page.locator('#returnDialog')).toBeVisible();

    expect((await readOrder(order.id)).status).toBe('pending');
    expect(await countRows()).toEqual(before);
  });

  test('AC-12-4 按了退回又取消', async ({ page, request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await page.goto('/kitchen.html');
    await card(page, order.id).getByRole('button', { name: '退回' }).click();
    await expect(page.locator('#returnDialog')).toBeVisible();
    await page.getByRole('button', { name: '取消' }).click();
    await expect(page.locator('#returnDialog')).toBeHidden();
    await expect(page.locator('#todo').locator(`[data-order="${order.id}"] .badge`)).toHaveText('待接單');
    expect((await readOrder(order.id)).status).toBe('pending');
  });
});
