/* 小森食堂 點餐系統：資料庫連線（只在後端使用，金鑰不會送到前端） */
const { createClient } = require('@supabase/supabase-js');

// 用 .env 裡的網址和 secret key 建立 Supabase 連線
function createDb(url, secretKey) {
  return createClient(url, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

module.exports = { createDb };
