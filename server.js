/* 小森食堂 點餐系統：後端進入點。
   提供 public/ 裡的網頁，以及前端呼叫的 API；資料存在 Supabase。 */
const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const { createDb } = require('./db');
const {
  STATUS, MSG, checkNewOrder, checkAdvance, checkReturn, parseOrderId, startOfTodayTaipei,
} = require('./rules');

const PORT = Number(process.env.PORT) || 3000;
const ENV_PATH = path.join(__dirname, '.env');

// 讀 .env，缺東西時用白話說清楚，然後停止啟動
function loadSettings() {
  if (fs.existsSync(ENV_PATH)) {
    process.loadEnvFile(ENV_PATH);
  }
  const missing = ['SUPABASE_URL', 'SUPABASE_SECRET_KEY'].filter((k) => !process.env[k] || !process.env[k].trim());
  if (missing.length) {
    console.error('');
    console.error('伺服器沒有啟動：資料庫的設定還沒填好。');
    if (!fs.existsSync(ENV_PATH)) {
      console.error('・專案資料夾裡找不到 .env 檔案。請把 .env.example 複製一份，改名成 .env。');
    }
    for (const k of missing) {
      const hint = k === 'SUPABASE_URL'
        ? 'Supabase 專案網址，在 Project Settings → Data API 可以找到'
        : 'Supabase 的 secret key（開頭是 sb_secret_），在 Project Settings → API Keys 可以找到';
      console.error(`・.env 裡缺少 ${k}：請填入${hint}。`);
    }
    console.error('填好後存檔，再執行一次 npm start。');
    console.error('');
    process.exit(1);
  }
  return { url: process.env.SUPABASE_URL.trim(), key: process.env.SUPABASE_SECRET_KEY.trim() };
}

const settings = loadSettings();
const db = createDb(settings.url, settings.key);
const app = express();

app.use(express.json({ limit: '20kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// 首頁直接帶到點餐頁
app.get('/', (req, res) => res.redirect('/order.html'));

// 把資料庫的訂單轉成前端用的樣子
function toClient(row) {
  const items = (row.order_items || [])
    .slice()
    .sort((a, b) => a.id - b.id)
    .map((it) => ({ menuItemId: it.menu_item_id, name: it.name, unitPrice: it.unit_price, qty: it.qty }));
  return {
    id: row.id,
    tableNo: row.table_no,
    status: row.status,
    total: row.total,
    createdAt: row.created_at,
    acceptedAt: row.accepted_at,
    completedAt: row.completed_at,
    returnedAt: row.returned_at,
    returnReason: row.return_reason,
    items,
  };
}

const ORDER_COLUMNS = '*, order_items(*)';

// 資料庫出錯時丟出，交給最後的錯誤處理
function failIf(error) {
  if (error) throw Object.assign(new Error(error.message), { dbError: true });
}

// 讀一筆訂單（含品項）；沒有就回傳 null
async function findOrder(id) {
  const { data, error } = await db.from('orders').select(ORDER_COLUMNS).eq('id', id).maybeSingle();
  failIf(error);
  return data;
}

// 讀菜單，照排序
async function readMenu() {
  const { data, error } = await db.from('menu_items').select('id, name, price, sort_order').order('sort_order');
  failIf(error);
  return data;
}

// GET /api/menu：菜單
app.get('/api/menu', async (req, res) => {
  const menu = await readMenu();
  res.json(menu.map((m) => ({ id: m.id, name: m.name, price: m.price })));
});

// POST /api/orders：送出訂單；後端再檢查一次，並自己重算金額
app.post('/api/orders', async (req, res) => {
  const menu = await readMenu();
  const result = checkNewOrder(req.body, menu);
  if (result.error) return res.status(400).json({ error: result.error });

  const { data: newId, error } = await db.rpc('create_order', {
    p_table_no: result.tableNo,
    p_total: result.total,
    p_items: result.lines,
  });
  failIf(error);

  const order = await findOrder(newId);
  res.status(201).json(toClient(order));
});

// GET /api/orders/:id：查一筆訂單
app.get('/api/orders/:id', async (req, res) => {
  const id = parseOrderId(req.params.id);
  const order = id && (await findOrder(id));
  if (!order) return res.status(404).json({ error: MSG.notFound });
  res.json(toClient(order));
});

// GET /api/kitchen/orders：廚房清單，分成待處理與今天的已完成（含已退回）
app.get('/api/kitchen/orders', async (req, res) => {
  const [active, done] = await Promise.all([
    db.from('orders').select(ORDER_COLUMNS)
      .in('status', [STATUS.pending, STATUS.preparing])
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
    db.from('orders').select(ORDER_COLUMNS)
      .in('status', [STATUS.completed, STATUS.returned])
      .gte('created_at', startOfTodayTaipei().toISOString())
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }),
  ]);
  failIf(active.error);
  failIf(done.error);
  res.json({ active: active.data.map(toClient), done: done.data.map(toClient) });
});

// 只在訂單還是「原本的狀態」時才更新，避免兩台平板同時按造成重複修改
async function updateIfStatus(id, fromStatus, changes) {
  const { data, error } = await db.from('orders')
    .update(changes)
    .eq('id', id)
    .eq('status', fromStatus)
    .select('id');
  failIf(error);
  return data.length > 0;
}

// PATCH /api/orders/:id/status：狀態往下走一步（接單、已送餐）
app.patch('/api/orders/:id/status', async (req, res) => {
  const id = parseOrderId(req.params.id);
  const order = id && (await findOrder(id));
  if (!order) return res.status(404).json({ error: MSG.notFound });

  const to = req.body && req.body.to;
  const problem = checkAdvance(order.status, to);
  if (problem) return res.status(400).json({ error: problem });

  const now = new Date().toISOString();
  const changes = { status: to };
  if (to === STATUS.preparing) changes.accepted_at = now;
  if (to === STATUS.completed) changes.completed_at = now;

  const ok = await updateIfStatus(id, order.status, changes);
  if (!ok) {
    // 讀完到寫入之間，別台平板已經改過；照最新狀態回覆原因
    const latest = await findOrder(id);
    return res.status(400).json({ error: checkAdvance(latest.status, to) || MSG.sequence });
  }
  res.json(toClient(await findOrder(id)));
});

// POST /api/orders/:id/return：廚房退回訂單，要附原因
app.post('/api/orders/:id/return', async (req, res) => {
  const id = parseOrderId(req.params.id);
  const order = id && (await findOrder(id));
  if (!order) return res.status(404).json({ error: MSG.notFound });

  const result = checkReturn(order.status, req.body && req.body.reason);
  if (result.error) return res.status(400).json({ error: result.error });

  const ok = await updateIfStatus(id, order.status, {
    status: STATUS.returned,
    return_reason: result.reason,
    returned_at: new Date().toISOString(),
  });
  if (!ok) {
    const latest = await findOrder(id);
    const again = checkReturn(latest.status, result.reason);
    return res.status(400).json({ error: again.error || MSG.sequence });
  }
  res.json(toClient(await findOrder(id)));
});

// 找不到的 API
app.use('/api', (req, res) => res.status(404).json({ error: '沒有這個功能' }));

// 最後的錯誤處理：格式錯誤回 400，其他回 500；不把內部細節丟給前端
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') {
    return res.status(400).json({ error: MSG.badOrder });
  }
  console.error('處理請求時出錯：', err.message);
  res.status(500).json({ error: '伺服器出了問題，請稍後再試' });
});

// 啟動伺服器；真的開始接收連線才印出「已啟動」，失敗時用白話說明原因
const server = app.listen(PORT);

server.on('listening', () => {
  console.log(`小森食堂點餐系統已啟動：http://localhost:${PORT}`);
  console.log(`・客人點餐頁 http://localhost:${PORT}/order.html`);
  console.log(`・廚房頁     http://localhost:${PORT}/kitchen.html`);
});

server.on('error', (err) => {
  console.error('');
  if (err.code === 'EADDRINUSE') {
    console.error(`伺服器沒有啟動：${PORT} 埠已經有其他程式在用。`);
    console.error('最常見的原因是另一個視窗已經在跑 npm start。');
    console.error('請到那個視窗按 Ctrl＋C 關掉，或直接用那一個，不用再開一次。');
  } else {
    console.error(`伺服器沒有啟動：${err.message}`);
  }
  console.error('');
  process.exit(1);
});
