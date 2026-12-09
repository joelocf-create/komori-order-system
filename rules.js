/* 小森食堂 點餐系統：業務規則。
   這個檔案只放規則（檢查、算錢、狀態能不能改），不碰資料庫，方便單獨測試。 */

// 訂單狀態：只能照順序往下走；已完成、已退回是最後一站
const STATUS = {
  pending: 'pending',
  preparing: 'preparing',
  completed: 'completed',
  returned: 'returned',
};

// 每個狀態的下一步
const NEXT = {
  pending: 'preparing',
  preparing: 'completed',
  completed: null,
  returned: null,
};

// 錯誤訊息，文字以 PRD.md 和驗收情境.md 為準
const MSG = {
  table: '請選擇桌號',
  noItems: '請至少選一項餐點',
  qtyMin: '數量至少要 1',
  qtyMax: '單項最多 20 份',
  notOnMenu: '菜單上沒有這項餐點',
  badOrder: '送出的資料格式不對',
  notFound: '找不到這筆訂單',
  sequence: '狀態只能照順序往下走',
  alreadyAccepted: '這筆訂單已經接單',
  alreadyCompleted: '這筆訂單已經完成',
  alreadyReturned: '這筆訂單已經退回',
  reasonRequired: '請填寫退回原因',
  reasonTooLong: '退回原因最多 50 字',
};

const TABLE_MIN = 1;
const TABLE_MAX = 10;
const QTY_MIN = 1;
const QTY_MAX = 20;
const REASON_MAX = 50;

// 檢查客人送來的訂單，並照菜單重算金額；回傳 { error } 或 { tableNo, lines, total }
function checkNewOrder(body, menu) {
  if (!body || typeof body !== 'object') return { error: MSG.badOrder };

  const tableNo = body.tableNo;
  if (!Number.isInteger(tableNo) || tableNo < TABLE_MIN || tableNo > TABLE_MAX) {
    return { error: MSG.table };
  }

  const items = body.items;
  if (!Array.isArray(items) || items.length === 0) return { error: MSG.noItems };

  // 同一項餐點出現兩次時，數量合併計算
  const qtyById = new Map();
  for (const it of items) {
    if (!it || typeof it !== 'object') return { error: MSG.badOrder };
    const menuItem = menu.find((m) => m.id === it.menuItemId);
    if (!menuItem) return { error: MSG.notOnMenu };
    if (!Number.isInteger(it.qty) || it.qty < QTY_MIN) return { error: MSG.qtyMin };
    if (it.qty > QTY_MAX) return { error: MSG.qtyMax };
    qtyById.set(menuItem.id, (qtyById.get(menuItem.id) || 0) + it.qty);
  }

  const lines = [];
  for (const [id, qty] of qtyById) {
    if (qty > QTY_MAX) return { error: MSG.qtyMax };
    const m = menu.find((x) => x.id === id);
    lines.push({ menu_item_id: m.id, name: m.name, unit_price: m.price, qty });
  }

  const total = lines.reduce((sum, l) => sum + l.unit_price * l.qty, 0);
  return { tableNo, lines, total };
}

// 判斷訂單能不能從目前狀態改成 to；可以回傳 null，不行回傳原因
function checkAdvance(current, to) {
  if (current === STATUS.completed) return MSG.alreadyCompleted;
  if (current === STATUS.returned) return MSG.alreadyReturned;
  if (NEXT[current] === to) return null;
  // 別台平板已經接過單，這台又按一次「接單」
  if (current === STATUS.preparing && to === STATUS.preparing) return MSG.alreadyAccepted;
  return MSG.sequence;
}

// 判斷訂單能不能退回；可以回傳 { reason }（去掉前後空白），不行回傳 { error }
function checkReturn(current, reason) {
  if (current === STATUS.completed) return { error: MSG.alreadyCompleted };
  if (current === STATUS.returned) return { error: MSG.alreadyReturned };
  if (current !== STATUS.pending && current !== STATUS.preparing) return { error: MSG.sequence };
  const text = typeof reason === 'string' ? reason.trim() : '';
  if (text === '') return { error: MSG.reasonRequired };
  if ([...text].length > REASON_MAX) return { error: MSG.reasonTooLong };
  return { reason: text };
}

// 把網址上的訂單編號轉成正整數；不合法回傳 null
function parseOrderId(raw) {
  if (!/^\d{1,15}$/.test(String(raw))) return null;
  const id = Number(raw);
  return id >= 1 ? id : null;
}

// 算出「台灣時間今天 00:00」對應的 UTC 時間，給廚房已完成區用
function startOfTodayTaipei(now = new Date()) {
  const offsetMs = 8 * 60 * 60 * 1000;
  const t = new Date(now.getTime() + offsetMs);
  const midnightUtc = Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate());
  return new Date(midnightUtc - offsetMs);
}

module.exports = {
  STATUS,
  NEXT,
  MSG,
  REASON_MAX,
  checkNewOrder,
  checkAdvance,
  checkReturn,
  parseOrderId,
  startOfTodayTaipei,
};
