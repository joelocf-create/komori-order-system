/* 後端規則的自動測試：對應驗收情境 AC-10、AC-11、AC-13，以及 AC-04-4。
   這些測試都繞過畫面，直接把請求送到後端。 */
const { test, expect } = require('@playwright/test');
const { countRows, readOrder, createOrder, advance, MENU } = require('./helpers');

// 送出一個應該被擋下的訂單，確認回 400、原因正確，而且資料庫沒有新增訂單
async function expectRejectedOrder(request, body, message) {
  const before = await countRows();
  const res = await request.post('/api/orders', { data: body });
  expect(res.status()).toBe(400);
  expect((await res.json()).error).toBe(message);
  expect(await countRows()).toEqual(before);
}

test.describe('AC-10 後端拒絕亂填的訂單', () => {
  test('AC-10-1 數量是 0', async ({ request }) => {
    await expectRejectedOrder(request, { tableNo: 3, items: [{ menuItemId: MENU.牛肉麵, qty: 0 }] }, '數量至少要 1');
  });

  test('AC-10-2 數量超過 20', async ({ request }) => {
    await expectRejectedOrder(request, { tableNo: 3, items: [{ menuItemId: MENU.牛肉麵, qty: 21 }] }, '單項最多 20 份');
  });

  test('AC-10-3 數量不是整數', async ({ request }) => {
    await expectRejectedOrder(request, { tableNo: 3, items: [{ menuItemId: MENU.牛肉麵, qty: 1.5 }] }, '數量至少要 1');
  });

  test('AC-10-4 沒有桌號', async ({ request }) => {
    await expectRejectedOrder(request, { items: [{ menuItemId: MENU.牛肉麵, qty: 1 }] }, '請選擇桌號');
  });

  test('AC-10-5 桌號不在 1～10', async ({ request }) => {
    for (const tableNo of [11, 0, 3.5, '三']) {
      await expectRejectedOrder(request, { tableNo, items: [{ menuItemId: MENU.牛肉麵, qty: 1 }] }, '請選擇桌號');
    }
  });

  test('AC-10-6 沒有任何餐點', async ({ request }) => {
    await expectRejectedOrder(request, { tableNo: 3, items: [] }, '請至少選一項餐點');
  });

  test('AC-10-7 菜單上沒有的餐點', async ({ request }) => {
    await expectRejectedOrder(request, { tableNo: 3, items: [{ menuItemId: 99, qty: 1 }] }, '菜單上沒有這項餐點');
  });

  test('AC-10-8 一項對、一項錯，整張都不存', async ({ request }) => {
    await expectRejectedOrder(
      request,
      { tableNo: 3, items: [{ menuItemId: MENU.牛肉麵, qty: 1 }, { menuItemId: 99, qty: 1 }] },
      '菜單上沒有這項餐點',
    );
  });

  test('AC-10-9 前端送來的金額被忽略，以後端重算為準', async ({ request }) => {
    const before = await countRows();
    const res = await request.post('/api/orders', {
      data: { tableNo: 3, items: [{ menuItemId: MENU.牛肉麵, qty: 1 }], total: 1 },
    });
    expect(res.status()).toBe(201);
    const order = await res.json();
    expect(order.total).toBe(180);
    const saved = await readOrder(order.id);
    expect(saved.total).toBe(180);
    expect(saved.status).toBe('pending');
    expect(await countRows()).toEqual({ orders: before.orders + 1, items: before.items + 1 });
  });

  test('AC-04-2 合計照菜單重算，名稱與單價一起存下', async ({ request }) => {
    const order = await createOrder(request, 5, [
      { menuItemId: MENU.滷肉飯, qty: 2 },
      { menuItemId: MENU.燙青菜, qty: 1 },
      { menuItemId: MENU.餛飩湯, qty: 1 },
    ]);
    expect(order.total).toBe(260);
    const saved = await readOrder(order.id);
    expect(saved.total).toBe(260);
    const names = saved.order_items.map((i) => `${i.name}:${i.unit_price}:${i.qty}`).sort();
    expect(names).toEqual(['滷肉飯:60:2', '燙青菜:50:1', '餛飩湯:90:1'].sort());
  });
});

test.describe('AC-11 後端拒絕跳過或倒退狀態', () => {
  // 送出一個應該被擋下的改狀態請求，確認原因、狀態不變、沒有新增訂單
  async function expectRejectedAdvance(request, id, to, message, status) {
    const before = await countRows();
    const res = await request.patch(`/api/orders/${id}/status`, { data: { to } });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toBe(message);
    expect((await readOrder(id)).status).toBe(status);
    expect(await countRows()).toEqual(before);
  }

  test('AC-11-1 照順序往下走一步，並記下時間', async ({ request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    const a = await advance(request, order.id, 'preparing');
    expect(a.status).toBe('preparing');
    expect(a.acceptedAt).toBeTruthy();
    const b = await advance(request, order.id, 'completed');
    expect(b.status).toBe('completed');
    expect(b.completedAt).toBeTruthy();
  });

  test('AC-11-2 待接單直接改成已完成', async ({ request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await expectRejectedAdvance(request, order.id, 'completed', '狀態只能照順序往下走', 'pending');
  });

  test('AC-11-3 往回改', async ({ request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await advance(request, order.id, 'preparing');
    await expectRejectedAdvance(request, order.id, 'pending', '狀態只能照順序往下走', 'preparing');
  });

  test('AC-11-4 已完成的訂單再改', async ({ request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await advance(request, order.id, 'preparing');
    await advance(request, order.id, 'completed');
    await expectRejectedAdvance(request, order.id, 'preparing', '這筆訂單已經完成', 'completed');
  });

  test('AC-11-5 改不存在的訂單', async ({ request }) => {
    const before = await countRows();
    const res = await request.patch('/api/orders/999999999/status', { data: { to: 'preparing' } });
    expect(res.status()).toBe(404);
    expect((await res.json()).error).toBe('找不到這筆訂單');
    expect(await countRows()).toEqual(before);
  });

  test('AC-11-6 狀態值亂填', async ({ request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await expectRejectedAdvance(request, order.id, '已付款', '狀態只能照順序往下走', 'pending');
  });

  test('AC-08-3（後端）同一筆接單兩次，第二次被擋下，接單時間只記一次', async ({ request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    const first = await advance(request, order.id, 'preparing');
    await expectRejectedAdvance(request, order.id, 'preparing', '這筆訂單已經接單', 'preparing');
    expect(new Date((await readOrder(order.id)).accepted_at).getTime()).toBe(new Date(first.acceptedAt).getTime());
  });
});

test.describe('AC-04-4 查不存在的訂單', () => {
  test('後端回 404', async ({ request }) => {
    const res = await request.get('/api/orders/999999999');
    expect(res.status()).toBe(404);
    expect((await res.json()).error).toBe('找不到這筆訂單');
  });
});

test.describe('AC-13 後端拒絕不合規則的退回', () => {
  // 送出一個應該被擋下的退回請求
  async function expectRejectedReturn(request, id, reason, message, status) {
    const before = await countRows();
    const res = await request.post(`/api/orders/${id}/return`, { data: { reason } });
    expect(res.status()).toBe(400);
    expect((await res.json()).error).toBe(message);
    expect((await readOrder(id)).status).toBe(status);
    expect(await countRows()).toEqual(before);
  }

  test('AC-13-1 原因空白', async ({ request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await expectRejectedReturn(request, order.id, '   ', '請填寫退回原因', 'pending');
  });

  test('AC-13-2 原因超過 50 字', async ({ request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await expectRejectedReturn(request, order.id, '賣'.repeat(51), '退回原因最多 50 字', 'pending');
  });

  test('AC-13-3 已完成的訂單不能退回', async ({ request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    await advance(request, order.id, 'preparing');
    await advance(request, order.id, 'completed');
    await expectRejectedReturn(request, order.id, '客人不要了', '這筆訂單已經完成', 'completed');
  });

  test('AC-13-4 已退回的訂單不能再改', async ({ request }) => {
    const order = await createOrder(request, 3, [{ menuItemId: MENU.牛肉麵, qty: 1 }]);
    const res = await request.post(`/api/orders/${order.id}/return`, { data: { reason: '牛肉麵賣完了' } });
    expect(res.status()).toBe(200);

    const before = await countRows();
    const a = await request.patch(`/api/orders/${order.id}/status`, { data: { to: 'preparing' } });
    expect(a.status()).toBe(400);
    expect((await a.json()).error).toBe('這筆訂單已經退回');
    const b = await request.post(`/api/orders/${order.id}/return`, { data: { reason: '再退一次' } });
    expect(b.status()).toBe(400);
    expect((await b.json()).error).toBe('這筆訂單已經退回');

    const saved = await readOrder(order.id);
    expect(saved.status).toBe('returned');
    expect(saved.return_reason).toBe('牛肉麵賣完了');
    expect(await countRows()).toEqual(before);
  });

  test('AC-13-5 退回不存在的訂單', async ({ request }) => {
    const before = await countRows();
    const res = await request.post('/api/orders/999999999/return', { data: { reason: '測試' } });
    expect(res.status()).toBe(404);
    expect((await res.json()).error).toBe('找不到這筆訂單');
    expect(await countRows()).toEqual(before);
  });
});
