/* 自動測試共用的小工具：直接數資料庫筆數、用 API 建訂單、操作點餐頁。 */
const path = require('node:path');
const { createDb } = require('../db');

process.loadEnvFile(path.join(__dirname, '..', '.env'));
const db = createDb(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY);

// 數資料庫裡的訂單與訂單品項筆數，用來確認「資料庫沒有新增訂單」
async function countRows() {
  const o = await db.from('orders').select('id', { count: 'exact', head: true });
  const i = await db.from('order_items').select('id', { count: 'exact', head: true });
  if (o.error || i.error) throw new Error('數資料庫筆數失敗');
  return { orders: o.count, items: i.count };
}

// 直接從資料庫讀一筆訂單
async function readOrder(id) {
  const { data, error } = await db.from('orders').select('*, order_items(*)').eq('id', id).single();
  if (error) throw new Error('讀訂單失敗');
  return data;
}

// 用 API 建一筆訂單，回傳訂單內容
async function createOrder(request, tableNo, items) {
  const res = await request.post('/api/orders', { data: { tableNo, items } });
  if (res.status() !== 201) throw new Error('建立測試訂單失敗：' + (await res.text()));
  return res.json();
}

// 用 API 把訂單往下推一步
async function advance(request, id, to) {
  const res = await request.patch(`/api/orders/${id}/status`, { data: { to } });
  if (!res.ok()) throw new Error('改狀態失敗：' + (await res.text()));
  return res.json();
}

// 菜單編號
const MENU = { 牛肉麵: 1, 餛飩湯: 2, 滷肉飯: 3, 燙青菜: 4, 紅茶: 5 };

// 在點餐頁按某項餐點的「＋」幾次
async function addItem(page, name, times = 1) {
  for (let i = 0; i < times; i++) {
    await page.getByRole('button', { name: `${name} 加一份` }).click();
  }
}

// 打開點餐頁並等菜單載入完成
async function openOrderPage(page) {
  await page.goto('/order.html');
  await page.getByRole('button', { name: '牛肉麵 加一份' }).waitFor();
}

module.exports = { db, countRows, readOrder, createOrder, advance, MENU, addItem, openOrderPage };
