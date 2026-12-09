/* 小森食堂 點餐系統：三個頁面共用的小工具。
   前端只呼叫自己的後端 API，不直接連資料庫。 */

const POLL_MS = 5000; // 客人狀態頁、廚房頁每 5 秒查一次

// 每個狀態給客人和廚房看的字
const STATUS_TEXT = {
  pending: { label: '待接單', customerText: '訂單已送出，等廚房接單', action: '接單', next: 'preparing' },
  preparing: { label: '準備中', customerText: '準備中', action: '已送餐', next: 'completed' },
  completed: { label: '已完成', customerText: '訂單已完成，請到櫃檯結帳', action: null, next: null },
  returned: { label: '已退回', customerText: '訂單已退回', action: null, next: null },
};

// 金額寫成 NT$180
function money(n) {
  return 'NT$' + n;
}

// 時間一律用台灣時間，寫成 12:05
function timeText(iso) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Taipei', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const get = (type) => parts.find((p) => p.type === type).value;
  return get('hour') + ':' + get('minute');
}

// 把文字裡的特殊符號換掉，避免被當成網頁標籤
function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// 呼叫後端 API；失敗時丟出錯誤，錯誤上帶 status（連不上時是 0）和後端給的原因
async function api(path, options = {}) {
  const init = { method: options.method || 'GET', headers: {} };
  if (options.body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  let res;
  try {
    res = await fetch(path, init);
  } catch (_) {
    const err = new Error('連不上伺服器，請確認網路後再試一次。');
    err.status = 0;
    throw err;
  }
  let data = null;
  try { data = await res.json(); } catch (_) { /* 沒有內容就算了 */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || '伺服器出了問題，請稍後再試');
    err.status = res.status;
    throw err;
  }
  return data;
}
