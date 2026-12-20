import { expect, test } from '@playwright/test'
import { fetchGoogleBooks, fetchNdl, fetchOpenBD } from '@/libs/bookInfo/lookupBookInfo'

/**
 * 外部APIに実際に接続し、書籍情報が取得できることを確認するテスト
 * `yarn e2e:live` で実行する（通常の `yarn e2e` では実行しない）
 *
 * - 各取得元のAPI仕様変更・障害の検知が目的のため、取得元ごとに個別に確認する
 * - Google Books は GOOGLE_BOOKS_API_KEY が未設定の場合はスキップする
 *   （キーなしだと共有の利用上限に達して 429 になりやすく、結果が安定しないため）
 */

/** 確認に使う書籍（いずれの取得元にも収録されている想定の定番書籍） */
const KNOWN_BOOK = {
  // リーダブルコード（オライリー・ジャパン）
  isbn: '9784873115658',
  titleKeyword: 'リーダブルコード',
}

test.describe('外部APIから書籍情報を取得できる', () => {
  test('Google Books', async () => {
    test.skip(!process.env.GOOGLE_BOOKS_API_KEY, 'GOOGLE_BOOKS_API_KEY が未設定のためスキップ')

    const book = await fetchGoogleBooks(KNOWN_BOOK.isbn)

    expect(book?.title).toContain(KNOWN_BOOK.titleKeyword)
  })

  test('OpenBD', async () => {
    const book = await fetchOpenBD(KNOWN_BOOK.isbn)

    expect(book?.title).toContain(KNOWN_BOOK.titleKeyword)
  })

  test('国立国会図書館サーチ', async () => {
    const book = await fetchNdl(KNOWN_BOOK.isbn)

    expect(book?.title).toContain(KNOWN_BOOK.titleKeyword)
  })

  test('書籍登録画面でISBNを入力すると、実際の外部APIから取得した書籍情報が表示される', async ({
    page,
  }) => {
    await page.goto('/books/register')

    await page.getByLabel('ISBN（13桁または10桁）を入力してください').fill(KNOWN_BOOK.isbn)

    await expect(page.getByText('こちらの本でしょうか？')).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(KNOWN_BOOK.titleKeyword).first()).toBeVisible()
    // 登録はしない（実データに依存するため、表示の確認までとする）
  })
})
