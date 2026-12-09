/* 客人端的自動測試：對應驗收情境 AC-01～AC-06、AC-09。 */
const { test, expect } = require('@playwright/test');
const { countRows, readOrder, createOrder, advance, MENU, addItem, openOrderPage } = require('./helpers');

// 狀態頁換狀態的等待上限：每 5 秒查一次，再加上連資料庫的時間
const POLL_WAIT = 6500;

test.describe('AC-01 菜單的載入中、空的、出錯', () => {
  test('AC-01-1 菜單載入中，再載入成功', async ({ page }) => {
    await page.route('**/api/menu', async (route) => {
      await new Promise((r) => setTimeout(r, 1000));
      await route.continue();
    });
    await page.goto('/order.html');
    await expect(page.getByText('菜單載入中')).toBeVisible();
    await expect(page.locator('#submitBtn')).toBeDisabled();
    await expect(page.locator('.menu-item')).toHaveCount(5);
    await expect(page.locator('.menu-item').first()).toContainText('牛肉麵');
    await expect(page.locator('.menu-item').first()).toContainText('NT$180');
  });

  test('AC-01-2 菜單是空的', async ({ page }) => {
    await page.route('**/api/menu', (route) => route.fulfill({ json: [] }));
    await page.goto('/order.html');
    await expect(page.getByText('今天的餐點都賣完了')).toBeVisible();
    await expect(page.locator('#submitBtn')).toBeDisabled();
  });

  test('AC-01-3 菜單載入失敗，按重試後成功', async ({ page }) => {
    await page.route('**/api/menu', (route) => route.abort());
    await page.goto('/order.html');
    await expect(page.getByText('菜單載入失敗')).toBeVisible();
    await expect(page.getByText('連不上伺服器，請確認網路後再試一次。')).toBeVisible();
    await expect(page.locator('#submitBtn')).toBeDisabled();

    await page.unroute('**/api/menu');
    await page.getByRole('button', { name: '重試' }).click();
    await expect(page.locator('.menu-item')).toHaveCount(5);
  });
});

test.describe('AC-02 沒選餐點時不能送出', () => {
  test('AC-02-1 一進來還沒選任何餐點', async ({ page }) => {
    await openOrderPage(page);
    await expect(page.locator('#sumCount')).toHaveText('還沒選餐點');
    await expect(page.locator('#sumTotal')).toHaveText('NT$0');
    await expect(page.locator('#submitBtn')).toBeDisabled();
  });

  test('AC-02-2 選了餐點後可以送出，合計即時更新', async ({ page }) => {
    await openOrderPage(page);
    await addItem(page, '牛肉麵', 1);
    await addItem(page, '紅茶', 2);
    await expect(page.locator('#sumCount')).toHaveText('已選 3 份');
    await expect(page.locator('#sumTotal')).toHaveText('NT$240');
    await expect(page.locator('#submitBtn')).toBeEnabled();
  });

  test('AC-02-3 把數量全部減回 0', async ({ page }) => {
    await openOrderPage(page);
    await addItem(page, '牛肉麵', 1);
    await page.getByRole('button', { name: '牛肉麵 減一份' }).click();
    await expect(page.getByLabel('牛肉麵 數量')).toHaveText('0');
    await expect(page.locator('#sumCount')).toHaveText('還沒選餐點');
    await expect(page.locator('#sumTotal')).toHaveText('NT$0');
    await expect(page.locator('#submitBtn')).toBeDisabled();
  });

  test('AC-02-4 單項數量到 20 份就不能再加', async ({ page }) => {
    const before = await countRows();
    await openOrderPage(page);
    await addItem(page, '滷肉飯', 20);
    await expect(page.getByLabel('滷肉飯 數量')).toHaveText('20');
    await expect(page.getByRole('button', { name: '滷肉飯 加一份' })).toBeDisabled();
    expect(await countRows()).toEqual(before);
  });
});

test.describe('AC-03 沒選桌號不能送出', () => {
  test('AC-03-1 沒選桌號就按送出', async ({ page }) => {
    const before = await countRows();
    await openOrderPage(page);
    await addItem(page, '牛肉麵', 1);
    await page.locator('#submitBtn').click();
    await expect(page.locator('#tableErr')).toBeVisible();
    await expect(page.locator('#tableErr')).toHaveText('請選擇桌號');
    await expect(page.locator('#tableNo')).toHaveClass(/error/);
    await expect(page.locator('#tableNo')).toBeFocused();
    await expect(page).toHaveURL(/order\.html/);
    await expect(page.getByLabel('牛肉麵 數量')).toHaveText('1');
    expect(await countRows()).toEqual(before);
  });

  test('AC-03-2 補選桌號後提示消失，可以送出', async ({ page }) => {
    await openOrderPage(page);
    await addItem(page, '牛肉麵', 1);
    await page.locator('#submitBtn').click();
    await expect(page.locator('#tableErr')).toBeVisible();
    await page.selectOption('#tableNo', '3');
    await expect(page.locator('#tableErr')).toBeHidden();
    await expect(page.locator('#tableNo')).not.toHaveClass(/error/);
    await page.locator('#submitBtn').click();
    await expect(page).toHaveURL(/status\.html\?id=\d+/);
  });
});

test.describe('AC-04 送出成功後看到訂單內容', () => {
  test('AC-04-1 送出示範訂單', async ({ page }) => {
    const before = await countRows();
    await openOrderPage(page);
    await page.selectOption('#tableNo', '3');
    await addItem(page, '牛肉麵', 1);
    await page.locator('#submitBtn').click();

    await expect(page).toHaveURL(/status\.html\?id=\d+/);
    const id = Number(new URL(page.url()).searchParams.get('id'));
    await expect(page.locator('#statusBadge')).toHaveText('待接單');
    await expect(page.locator('#statusText')).toHaveText('訂單已送出，等廚房接單');
    await expect(page.locator('#orderNo')).toHaveText(`訂單編號 #${id}`);
    await expect(page.locator('#orderTable')).toHaveText(/^3 號桌・\d{2}:\d{2} 送出$/);
    await expect(page.locator('#orderItems')).toContainText('牛肉麵 ×1');
    await expect(page.locator('#orderItems')).toContainText('NT$180');
    await expect(page.locator('#orderTotal')).toHaveText('NT$180');

    const saved = await readOrder(id);
    expect(saved.status).toBe('pending');
    expect(saved.total).toBe(180);
    expect(saved.table_no).toBe(3);
    expect(await countRows()).toEqual({ orders: before.orders + 1, items: before.items + 1 });
  });

  test('AC-04-3 重新整理訂單狀態頁', async ({ page, request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await page.goto(`/status.html?id=${order.id}`);
    await expect(page.locator('#orderNo')).toHaveText(`訂單編號 #${order.id}`);
    await page.reload();
    await expect(page.locator('#orderNo')).toHaveText(`訂單編號 #${order.id}`);
    await expect(page.locator('#statusText')).toHaveText('訂單已送出，等廚房接單');
    await expect(page.locator('#orderTotal')).toHaveText('NT$180');
  });

  test('AC-04-4 打開不存在的訂單編號', async ({ page }) => {
    await page.goto('/status.html?id=999999999');
    await expect(page.getByText('找不到這筆訂單')).toBeVisible();
    await expect(page.getByRole('link', { name: '回到點餐頁' })).toHaveAttribute('href', 'order.html');
  });

  test('AC-04-5 同一桌加點，分開成兩張訂單', async ({ page, request }) => {
    const first = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await openOrderPage(page);
    await page.selectOption('#tableNo', '3');
    await addItem(page, '紅茶', 1);
    await page.locator('#submitBtn').click();
    await expect(page).toHaveURL(/status\.html\?id=\d+/);
    const secondId = Number(new URL(page.url()).searchParams.get('id'));
    expect(secondId).not.toBe(first.id);

    const a = await readOrder(first.id);
    expect(a.order_items.map((i) => i.name)).toEqual(['牛肉麵']);
    expect(a.total).toBe(180);
    const b = await readOrder(secondId);
    expect(b.order_items.map((i) => i.name)).toEqual(['紅茶']);
    expect(b.table_no).toBe(3);
  });
});

test.describe('AC-05、AC-06 客人頁跟著廚房的動作更新', () => {
  test('AC-05-1 廚房按「接單」後 5 秒內顯示準備中', async ({ page, request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await page.goto(`/status.html?id=${order.id}`);
    await expect(page.locator('#statusBadge')).toHaveText('待接單');
    await advance(request, order.id, 'preparing');
    await expect(page.locator('#statusBadge')).toHaveText('準備中', { timeout: POLL_WAIT });
    await expect(page.locator('#statusText')).toHaveText('準備中');
    await expect(page.locator('.steps .s').nth(1)).toHaveClass(/on/);
  });

  test('AC-05-2 狀態頁查詢時網路中斷', async ({ page, request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await page.goto(`/status.html?id=${order.id}`);
    await expect(page.locator('#statusText')).toHaveText('訂單已送出，等廚房接單');

    await page.route('**/api/orders/*', (route) => route.abort());
    await expect(page.locator('#offline')).toBeVisible({ timeout: POLL_WAIT });
    await expect(page.locator('#offline')).toHaveText('連線中斷，重新連線中');
    await expect(page.locator('#statusText')).toHaveText('訂單已送出，等廚房接單');

    await advance(request, order.id, 'preparing');
    await page.unroute('**/api/orders/*');
    await expect(page.locator('#offline')).toBeHidden({ timeout: POLL_WAIT });
    await expect(page.locator('#statusText')).toHaveText('準備中');
  });

  test('AC-06-1 廚房按「已送餐」後 5 秒內顯示已完成，並停止查詢', async ({ page, request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await advance(request, order.id, 'preparing');
    await page.goto(`/status.html?id=${order.id}`);
    await expect(page.locator('#statusBadge')).toHaveText('準備中');

    await advance(request, order.id, 'completed');
    await expect(page.locator('#statusText')).toHaveText('訂單已完成，請到櫃檯結帳 NT$180', { timeout: POLL_WAIT });

    // 停止查詢：接下來 6 秒內不應該再向後端查這筆訂單
    let calls = 0;
    page.on('request', (req) => { if (req.url().includes(`/api/orders/${order.id}`)) calls++; });
    await page.waitForTimeout(6000);
    expect(calls).toBe(0);

    await page.getByRole('link', { name: '再點一張' }).click();
    await expect(page).toHaveURL(/order\.html/);
  });
});

test.describe('AC-09 送出時連不上後端', () => {
  test('AC-09-1、AC-09-2 送出失敗資料保留，恢復後再送成功', async ({ page }) => {
    const before = await countRows();
    await openOrderPage(page);
    await page.selectOption('#tableNo', '3');
    await addItem(page, '牛肉麵', 1);
    await addItem(page, '紅茶', 2);

    await page.route('**/api/orders', (route) => route.abort());
    await page.locator('#submitBtn').click();
    await expect(page.locator('#submitErr')).toBeVisible();
    await expect(page.locator('#submitErr')).toHaveText('送出失敗，請再試一次');
    await expect(page.locator('#tableNo')).toHaveValue('3');
    await expect(page.getByLabel('牛肉麵 數量')).toHaveText('1');
    await expect(page.getByLabel('紅茶 數量')).toHaveText('2');
    await expect(page.locator('#sumTotal')).toHaveText('NT$240');
    await expect(page.locator('#submitBtn')).toBeEnabled();
    expect(await countRows()).toEqual(before);

    await page.unroute('**/api/orders');
    await page.locator('#submitBtn').click();
    await expect(page).toHaveURL(/status\.html\?id=\d+/);
    expect((await countRows()).orders).toBe(before.orders + 1);
  });

  test('AC-09-3 連按兩次送出只建立一筆', async ({ page }) => {
    const before = await countRows();
    await openOrderPage(page);
    await page.selectOption('#tableNo', '3');
    await addItem(page, '牛肉麵', 1);

    // 讓後端晚一點回應，確保第二次按的時候第一次還在送
    await page.route('**/api/orders', async (route) => {
      await new Promise((r) => setTimeout(r, 800));
      await route.continue();
    });
    await page.evaluate(() => {
      const b = document.getElementById('submitBtn');
      b.click();
      b.click();
    });
    await expect(page.locator('#submitBtn')).toHaveText('送出中');
    await expect(page.locator('#submitBtn')).toBeDisabled();
    await expect(page).toHaveURL(/status\.html\?id=\d+/);
    expect((await countRows()).orders).toBe(before.orders + 1);
  });
});
