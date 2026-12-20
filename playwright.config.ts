import { defineConfig, devices } from '@playwright/test'

/**
 * 外部API（Google Books / OpenBD / 国立国会図書館サーチ）に実際に接続して確認するテスト（e2e/live/）を
 * 実行するかどうか。`yarn e2e:live` で有効になる。
 * 実APIに依存して結果が安定しないため、通常の `yarn e2e`（PRごとのCI）では実行しない。
 */
const isLive = process.env.E2E_LIVE === 'true'

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  // 1テストあたりの上限（個別アクションのハング防止の最終防衛線）
  timeout: 90 * 1000,
  // 全テストの合計上限を3分に設定。万一ハングしてもジョブが
  // 無限に待ち続けず、3分で確実に打ち切られるようにする。
  globalTimeout: 3 * 60 * 1000,
  reporter: [
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['list'],
    ...(process.env.CI ? ([['github']] as const) : []),
  ],
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
    video: 'on',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'setup',
      testMatch: /.*\.setup\.ts/,
    },
    isLive
      ? {
          name: 'live',
          testMatch: /live\/.*\.spec\.ts/,
          use: {
            ...devices['Desktop Chrome'],
            storageState: 'e2e/.auth/user.json',
          },
          dependencies: ['setup'],
        }
      : {
          name: 'chromium',
          testIgnore: /live\//,
          use: {
            ...devices['Desktop Chrome'],
            storageState: 'e2e/.auth/user.json',
          },
          dependencies: ['setup'],
        },
  ],
  webServer: {
    command: 'yarn dev',
    url: 'http://localhost:3000',
    reuseExistingServer: !process.env.CI,
    timeout: 120 * 1000,
    env: {
      NEXT_PUBLIC_DEFAULT_PROVIDER: 'credentials',
      // サーバー側の fetch をテストからモックできるようにする（live では実APIに接続するため無効）
      NEXT_TEST_PROXY: isLive ? 'false' : 'true',
    },
  },
})
