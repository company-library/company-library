import { GET } from '@/app/api/books/lookup/route'

const { lookupBookInfoMock } = vi.hoisted(() => ({ lookupBookInfoMock: vi.fn() }))

vi.mock('@/libs/bookInfo/lookupBookInfo', () => ({
  lookupBookInfo: (...args: unknown[]) => lookupBookInfoMock(...args),
}))

describe('books lookup api', () => {
  const isbn = '9784774142296'
  const createRequest = (isbn: string) =>
    ({ url: `http://localhost:3000/api/books/lookup?isbn=${isbn}` }) as Request

  it('書籍が見つかった場合、書籍情報を返す', async () => {
    const book = { title: 'テスト書籍', description: '説明', imageUrl: 'https://example.com/a.jpg' }
    lookupBookInfoMock.mockResolvedValueOnce({ status: 'found', book })

    const result = await GET(createRequest(isbn))

    expect(result.status).toBe(200)
    expect(await result.json()).toEqual({ book })
    expect(lookupBookInfoMock).toBeCalledWith(isbn)
  })

  it('書籍が見つからなかった場合、bookにnullを返す', async () => {
    lookupBookInfoMock.mockResolvedValueOnce({ status: 'notFound' })

    const result = await GET(createRequest(isbn))

    expect(result.status).toBe(200)
    expect(await result.json()).toEqual({ book: null })
  })

  it('すべての外部APIでエラーになった場合、502エラーを返す', async () => {
    lookupBookInfoMock.mockResolvedValueOnce({ status: 'error' })

    const result = await GET(createRequest(isbn))

    expect(result.status).toBe(502)
    expect(await result.json()).toEqual({
      errorCode: '502',
      message: '書籍情報の取得に失敗しました。時間をおいて再度お試しください',
    })
  })

  it.each(['', '9784774142297', '4774142298', 'abc'])(
    'ISBN-13として正しくない値(%s)の場合、400エラーを返し外部APIは呼ばない',
    async (invalidIsbn) => {
      lookupBookInfoMock.mockClear()

      const result = await GET(createRequest(invalidIsbn))

      expect(result.status).toBe(400)
      expect(await result.json()).toEqual({ errorCode: '400', message: 'ISBNが正しくありません' })
      expect(lookupBookInfoMock).not.toBeCalled()
    },
  )
})
