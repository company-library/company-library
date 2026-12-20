import {
  fetchGoogleBooks,
  fetchNdl,
  fetchOpenBD,
  lookupBookInfo,
} from '@/libs/bookInfo/lookupBookInfo'

const isbn = '9784774142296'

type MockResponse = { ok: boolean; status: number; json?: unknown; text?: string }

/** URLの前方一致でレスポンスを返す fetch モックを作る */
const mockFetch = (responses: Record<string, MockResponse | Error>) => {
  const fetchMock = vi.fn().mockImplementation(async (url: string) => {
    const key = Object.keys(responses).find((prefix) => url.startsWith(prefix))
    if (!key) {
      return { ok: false, status: 404, json: async () => ({}), text: async () => '' }
    }
    const response = responses[key]
    if (response instanceof Error) {
      throw response
    }
    return {
      ok: response.ok,
      status: response.status,
      json: async () => response.json,
      text: async () => response.text ?? '',
      body: null,
    }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

const GOOGLE = 'https://www.googleapis.com/books/v1/volumes'
const OPENBD = 'https://api.openbd.jp/v1/get'
const NDL = 'https://ndlsearch.ndl.go.jp/api/opensearch'
const NDL_THUMBNAIL = 'https://ndlsearch.ndl.go.jp/thumbnail/'

const ndlXml = (itemBody: string) => `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcndl="http://ndl.go.jp/dcndl/terms/">
  <channel>
    <title>9784774142296 - 国立国会図書館サーチ OpenSearch</title>
    ${itemBody}
  </channel>
</rss>`

describe('lookupBookInfo', () => {
  beforeEach(() => {
    vi.unstubAllEnvs()
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  describe('fetchGoogleBooks', () => {
    it('書籍情報を取得し、サムネイルURLをhttpsに変換する', async () => {
      mockFetch({
        [GOOGLE]: {
          ok: true,
          status: 200,
          json: {
            items: [
              {
                volumeInfo: {
                  title: 'Google書籍',
                  description: '説明',
                  imageLinks: { thumbnail: 'http://books.google.com/books/content?id=xxx' },
                },
              },
            ],
          },
        },
      })

      expect(await fetchGoogleBooks(isbn)).toEqual({
        title: 'Google書籍',
        description: '説明',
        imageUrl: 'https://books.google.com/books/content?id=xxx',
      })
    })

    it('GOOGLE_BOOKS_API_KEYが設定されている場合はAPIキーを付与する', async () => {
      vi.stubEnv('GOOGLE_BOOKS_API_KEY', 'test-key')
      const fetchMock = mockFetch({ [GOOGLE]: { ok: true, status: 200, json: {} } })

      await fetchGoogleBooks(isbn)

      expect(fetchMock.mock.calls[0][0]).toBe(`${GOOGLE}?q=isbn:${isbn}&key=test-key`)
    })

    it('GOOGLE_BOOKS_API_KEYが未設定の場合はAPIキーを付与しない', async () => {
      vi.stubEnv('GOOGLE_BOOKS_API_KEY', '')
      const fetchMock = mockFetch({ [GOOGLE]: { ok: true, status: 200, json: {} } })

      await fetchGoogleBooks(isbn)

      expect(fetchMock.mock.calls[0][0]).toBe(`${GOOGLE}?q=isbn:${isbn}`)
    })

    it('該当がない場合はnullを返す', async () => {
      mockFetch({ [GOOGLE]: { ok: true, status: 200, json: { totalItems: 0 } } })

      expect(await fetchGoogleBooks(isbn)).toBeNull()
    })

    it('HTTPエラーの場合は例外を投げる', async () => {
      mockFetch({ [GOOGLE]: { ok: false, status: 429, json: {} } })

      await expect(fetchGoogleBooks(isbn)).rejects.toThrow('status: 429')
    })
  })

  describe('fetchOpenBD', () => {
    it('書籍情報を取得し、内容紹介を説明として使う', async () => {
      mockFetch({
        [OPENBD]: {
          ok: true,
          status: 200,
          json: [
            {
              summary: { title: 'OpenBD書籍', cover: 'https://cover.openbd.jp/9784774142296.jpg' },
              onix: {
                CollateralDetail: {
                  TextContent: [
                    { TextType: '02', Text: '短い説明' },
                    { TextType: '03', Text: '内容紹介' },
                  ],
                },
              },
            },
          ],
        },
      })

      expect(await fetchOpenBD(isbn)).toEqual({
        title: 'OpenBD書籍',
        description: '内容紹介',
        imageUrl: 'https://cover.openbd.jp/9784774142296.jpg',
      })
    })

    it('内容紹介がない場合は短い説明を使い、空の表紙はundefinedにする', async () => {
      mockFetch({
        [OPENBD]: {
          ok: true,
          status: 200,
          json: [
            {
              summary: { title: 'OpenBD書籍', cover: '' },
              onix: { CollateralDetail: { TextContent: [{ TextType: '02', Text: '短い説明' }] } },
            },
          ],
        },
      })

      expect(await fetchOpenBD(isbn)).toEqual({
        title: 'OpenBD書籍',
        description: '短い説明',
        imageUrl: undefined,
      })
    })

    it('該当がない場合はnullを返す', async () => {
      mockFetch({ [OPENBD]: { ok: true, status: 200, json: [null] } })

      expect(await fetchOpenBD(isbn)).toBeNull()
    })
  })

  describe('fetchNdl', () => {
    it('最初のitemからタイトルと巻次を取得し、書影があればURLを返す', async () => {
      mockFetch({
        [NDL]: {
          ok: true,
          status: 200,
          text: ndlXml(`<item>
      <title>技術書 &amp; 実践</title>
      <dc:title>技術書 &amp; 実践</dc:title>
      <dcndl:volume>上</dcndl:volume>
    </item>
    <item><title>別の本</title></item>`),
        },
        [NDL_THUMBNAIL]: { ok: true, status: 200 },
      })

      expect(await fetchNdl(isbn)).toEqual({
        title: '技術書 & 実践 上',
        imageUrl: `${NDL_THUMBNAIL}${isbn}.jpg`,
      })
    })

    it('書影がない場合はimageUrlをundefinedにする', async () => {
      mockFetch({
        [NDL]: { ok: true, status: 200, text: ndlXml('<item><title>NDL書籍</title></item>') },
        [NDL_THUMBNAIL]: { ok: false, status: 404 },
      })

      expect(await fetchNdl(isbn)).toEqual({ title: 'NDL書籍', imageUrl: undefined })
    })

    it('OpenSearch APIは10秒、書影の確認は5秒でタイムアウトする', async () => {
      const timeoutSpy = vi.spyOn(AbortSignal, 'timeout')
      mockFetch({
        [NDL]: { ok: true, status: 200, text: ndlXml('<item><title>NDL書籍</title></item>') },
        [NDL_THUMBNAIL]: { ok: true, status: 200 },
      })

      await fetchNdl(isbn)

      expect(timeoutSpy.mock.calls).toEqual([[10000], [5000]])
      timeoutSpy.mockRestore()
    })

    it('itemがない場合はnullを返す（channelのtitleは使わない）', async () => {
      mockFetch({ [NDL]: { ok: true, status: 200, text: ndlXml('') } })

      expect(await fetchNdl(isbn)).toBeNull()
    })
  })

  describe('lookupBookInfo', () => {
    it('項目ごとに Google Books → OpenBD → 国立国会図書館サーチ の優先順位でマージする', async () => {
      mockFetch({
        [GOOGLE]: {
          ok: true,
          status: 200,
          json: { items: [{ volumeInfo: { title: 'Google書籍' } }] },
        },
        [OPENBD]: {
          ok: true,
          status: 200,
          json: [
            {
              summary: { title: 'OpenBD書籍', cover: '' },
              onix: { CollateralDetail: { TextContent: [{ TextType: '03', Text: '内容紹介' }] } },
            },
          ],
        },
        [NDL]: { ok: true, status: 200, text: ndlXml('<item><title>NDL書籍</title></item>') },
        [NDL_THUMBNAIL]: { ok: true, status: 200 },
      })

      expect(await lookupBookInfo(isbn)).toEqual({
        status: 'found',
        book: {
          title: 'Google書籍',
          description: '内容紹介',
          imageUrl: `${NDL_THUMBNAIL}${isbn}.jpg`,
        },
      })
    })

    it('一部のAPIがエラーでも、他のAPIで見つかれば書籍情報を返す', async () => {
      mockFetch({
        [GOOGLE]: { ok: false, status: 429, json: {} },
        [OPENBD]: new Error('timeout'),
        [NDL]: { ok: true, status: 200, text: ndlXml('<item><title>NDL書籍</title></item>') },
        [NDL_THUMBNAIL]: { ok: false, status: 404 },
      })

      expect(await lookupBookInfo(isbn)).toEqual({
        status: 'found',
        book: { title: 'NDL書籍', description: '', imageUrl: undefined },
      })
      expect(console.error).toHaveBeenCalledTimes(2)
    })

    it('どのAPIでも見つからない場合は notFound を返す', async () => {
      mockFetch({
        [GOOGLE]: { ok: true, status: 200, json: { totalItems: 0 } },
        [OPENBD]: { ok: true, status: 200, json: [null] },
        [NDL]: { ok: true, status: 200, text: ndlXml('') },
      })

      expect(await lookupBookInfo(isbn)).toEqual({ status: 'notFound' })
    })

    it('すべてのAPIがエラーの場合は error を返す', async () => {
      mockFetch({
        [GOOGLE]: new Error('network error'),
        [OPENBD]: { ok: false, status: 500, json: {} },
        [NDL]: { ok: false, status: 503, text: '' },
      })

      expect(await lookupBookInfo(isbn)).toEqual({ status: 'error' })
    })
  })
})
