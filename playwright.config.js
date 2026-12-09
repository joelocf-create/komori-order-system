/* 小森食堂 點餐系統：自動測試設定。
   跑測試前會自動用 npm start 啟動伺服器；已經開著就直接用。 */
const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests',
  // 測試會數資料庫裡的訂單筆數，所以一次只跑一個，避免互相干擾
  workers: 1,
  fullyParallel: false,
  timeout: 30000,
  expect: { timeout: 5000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    command: 'npm start',
    url: 'http://localhost:3000/api/menu',
    reuseExistingServer: true,
    timeout: 30000,
  },
});
