import { expect } from '@playwright/test'
import { test } from 'next/experimental/testmode/playwright.js'

// シードデータのISBN（1111111111111〜4444444444444）と重複しない、チェックディジットが正しい値を使用
const TEST_ISBN = '9784000000000'

test.describe('書籍ライフサイクル（登録 → 貸出 → 返却）', () => {
  test.beforeEach(async ({ next }) => {
    // 書籍情報の外部API呼び出しはサーバー側（/api/books/lookup）で行われるため、
    // Next.js のテストモードでサーバー側の fetch をモックする
    next.onFetch((request) => {
      const url = request.url
      // Google Books API
      // imageLinks を含まないことで downloadAndPutImage が undefined を返し
      // Vercel Blob へのアップロードをスキップする
      if (url.startsWith(`https://www.googleapis.com/books/v1/volumes?q=isbn:${TEST_ISBN}`)) {
        return Response.json({
          items: [
            {
              volumeInfo: {
                title: 'E2Eテスト用書籍',
                description: 'E2Eテスト用の説明文です。自動テストにより登録された書籍です。',
              },
            },
          ],
        })
      }
      // OpenBD API（該当なし）
      if (url.startsWith('https://api.openbd.jp/')) {
        return Response.json([null])
      }
      // 国立国会図書館サーチ（該当なし）
      if (url.startsWith('https://ndlsearch.ndl.go.jp/api/opensearch')) {
        return new Response('<rss version="2.0"><channel><title>empty</title></channel></rss>', {
          headers: { 'Content-Type': 'application/xml' },
        })
      }
      if (url.startsWith('https://ndlsearch.ndl.go.jp/thumbnail/')) {
        return new Response(null, { status: 404 })
      }
      // それ以外（Gravatar など）は実際に通信する
      return 'continue'
    })
  })

  test('書籍の登録・貸出・返却ができる', async ({ page }) => {
    // ── 書籍登録 ────────────────────────────────────────────
    await page.goto('/books/register')

    await page.getByLabel('ISBN（13桁または10桁）を入力してください').fill(TEST_ISBN)

    // /api/books/lookup がモックされた外部APIの結果を返し、書籍情報が表示されるのを待つ
    await expect(page.getByText('こちらの本でしょうか？')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('E2Eテスト用書籍')).toBeVisible()

    // 保管場所を選択（1階 エントランス）
    // /api/locations の初回コンパイル(devサーバ)に時間がかかる場合があるため
    // 選択肢が読み込まれるまで明示的に待つ
    await expect(page.locator('#location-select option').nth(1)).toBeAttached({
      timeout: 60_000,
    })
    await page.locator('#location-select').selectOption({ index: 1 })

    await page.getByRole('button', { name: '登録する' }).click()

    // Server Action 完了後 /books/{id} へリダイレクトされるのを待つ
    await page.waitForURL(/\/books\/\d+/, { timeout: 15_000 })
    await expect(page.getByRole('heading', { name: 'E2Eテスト用書籍' })).toBeVisible()

    // ── 貸出 ────────────────────────────────────────────────
    const lendButton = page.getByRole('button', { name: '借りる' })
    await expect(lendButton).not.toBeDisabled()
    await lendButton.click()

    // 貸出ダイアログが開くのを待つ
    await expect(page.getByText('借りますか?')).toBeVisible()

    // 保管場所を選択（最初の選択肢）
    await page.locator('#locationSelect').selectOption({ index: 1 })

    // ダイアログ内の Ok ボタンをクリック
    await page.locator('dialog[open]').getByRole('button', { name: 'Ok' }).click()

    // 貸出完了：router.refresh() 後に返却するボタンが有効になるのを待つ
    await expect(page.getByRole('button', { name: '返却する' })).not.toBeDisabled({
      timeout: 15_000,
    })

    // ── 返却 ────────────────────────────────────────────────
    await page.getByRole('button', { name: '返却する' }).click()

    // 返却ダイアログが開くのを待つ
    await expect(page.getByText('返却しますか?')).toBeVisible()

    await page
      .locator('dialog[open]')
      .getByPlaceholder('感想を書いてください')
      .fill('E2Eテストからの返却感想です。大変参考になりました。')

    // ダイアログ内の Ok ボタンをクリック
    await page.locator('dialog[open]').getByRole('button', { name: 'Ok' }).click()

    // 返却完了：router.refresh() 後に返却するボタンが再び無効になるのを待つ
    await expect(page.getByRole('button', { name: '返却する' })).toBeDisabled({
      timeout: 15_000,
    })
    // 借りるボタンが再び有効になっていることを確認
    await expect(page.getByRole('button', { name: '借りる' })).not.toBeDisabled()
  })
})
