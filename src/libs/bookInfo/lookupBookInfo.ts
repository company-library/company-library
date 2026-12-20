import {
  GOOGLE_BOOK_SEARCH_QUERY,
  NDL_OPENSEARCH_QUERY,
  NDL_THUMBNAIL_URL,
  OPENBD_SEARCH_QUERY,
} from '@/constants'

/** 外部APIから取得した書籍情報 */
export type BookInfo = {
  title?: string
  description?: string
  imageUrl?: string
}

/** 外部APIへのリクエストのタイムアウト（ミリ秒） */
const REQUEST_TIMEOUT_MS = 5000
/**
 * 国立国会図書館サーチ（OpenSearch API）のタイムアウト（ミリ秒）
 * 応答に5秒以上かかることがあるため長めにする（各APIは並列に呼ぶため、遅くなるのは応答が遅いときのみ）
 */
const NDL_REQUEST_TIMEOUT_MS = 10000

const fetchWithTimeout = (url: string, timeoutMs: number = REQUEST_TIMEOUT_MS) =>
  fetch(url, { signal: AbortSignal.timeout(timeoutMs) })

/** 空文字・空白のみの文字列を undefined にする */
const nonEmpty = (str: string | undefined | null): string | undefined => {
  const trimmed = str?.trim()
  return trimmed ? trimmed : undefined
}

type GoogleBooksResponse = {
  items?: Array<{
    volumeInfo?: {
      title?: string
      subtitle?: string
      description?: string
      imageLinks?: {
        thumbnail?: string
      }
    }
  }>
}

/**
 * Google Books APIから書籍情報を取得する
 * 環境変数 GOOGLE_BOOKS_API_KEY が設定されていればAPIキーを付与する（未設定だと利用上限に達しやすい）
 * @param {string} isbn ISBN-13
 * @returns {Promise<BookInfo | null>} 見つからない場合はnull
 * @throws 通信エラー・HTTPエラーの場合
 */
export const fetchGoogleBooks = async (isbn: string): Promise<BookInfo | null> => {
  const apiKey = process.env.GOOGLE_BOOKS_API_KEY
  const url = `${GOOGLE_BOOK_SEARCH_QUERY}${isbn}${apiKey ? `&key=${encodeURIComponent(apiKey)}` : ''}`
  const res = await fetchWithTimeout(url)
  if (!res.ok) {
    throw new Error(`Google Books APIの呼び出しに失敗しました。status: ${res.status}`)
  }

  const data: GoogleBooksResponse = await res.json()
  const volumeInfo = data.items?.[0]?.volumeInfo
  if (!volumeInfo) {
    return null
  }

  return {
    title: nonEmpty(volumeInfo.title),
    description: nonEmpty(volumeInfo.description),
    // 混在コンテンツを避けるため https に揃える
    imageUrl: nonEmpty(volumeInfo.imageLinks?.thumbnail)?.replace(/^http:\/\//, 'https://'),
  }
}

type OpenBDResponse = Array<{
  summary?: {
    title?: string
    cover?: string
  }
  onix?: {
    CollateralDetail?: {
      TextContent?: Array<{
        TextType?: string
        Text?: string
      }>
    }
  }
} | null>

/**
 * OpenBD APIから書籍情報を取得する
 * 説明文はONIXの「内容紹介(03)」→「短い説明(02)」の順で採用する
 * @param {string} isbn ISBN-13
 * @returns {Promise<BookInfo | null>} 見つからない場合はnull
 * @throws 通信エラー・HTTPエラーの場合
 */
export const fetchOpenBD = async (isbn: string): Promise<BookInfo | null> => {
  const res = await fetchWithTimeout(`${OPENBD_SEARCH_QUERY}${isbn}`)
  if (!res.ok) {
    throw new Error(`OpenBD APIの呼び出しに失敗しました。status: ${res.status}`)
  }

  const data: OpenBDResponse = await res.json()
  const book = data?.[0]
  if (!book) {
    return null
  }

  const textContents = book.onix?.CollateralDetail?.TextContent ?? []
  const findText = (type: string) => textContents.find((text) => text.TextType === type)?.Text

  return {
    title: nonEmpty(book.summary?.title),
    description: nonEmpty(findText('03')) ?? nonEmpty(findText('02')),
    imageUrl: nonEmpty(book.summary?.cover),
  }
}

/** XMLの文字参照・CDATAを復元する */
const decodeXmlText = (text: string): string => {
  const cdata = text.match(/^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/)
  if (cdata) {
    return cdata[1]
  }
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/** XML文字列から指定したタグの最初の値を取り出す */
const extractTagText = (xml: string, tagName: string): string | undefined => {
  const match = xml.match(new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`))
  return match ? nonEmpty(decodeXmlText(match[1])) : undefined
}

/**
 * 国立国会図書館サーチの書影が存在すれば、そのURLを返す
 * @param {string} isbn ISBN-13
 * @returns {Promise<string | undefined>}
 */
const fetchNdlThumbnailUrl = async (isbn: string): Promise<string | undefined> => {
  const url = `${NDL_THUMBNAIL_URL}${isbn}.jpg`
  // HEADに対応していない可能性を考慮してGETで存在確認し、本文は読み捨てる
  const res = await fetchWithTimeout(url).catch(() => null)
  await res?.body?.cancel().catch(() => {})
  return res?.ok ? url : undefined
}

/**
 * 国立国会図書館サーチ（OpenSearch API）から書籍情報を取得する
 * 国内で出版された書籍を幅広くカバーしているため、他のAPIで見つからない場合の補完に使う
 * @param {string} isbn ISBN-13
 * @returns {Promise<BookInfo | null>} 見つからない場合はnull
 * @throws 通信エラー・HTTPエラーの場合
 */
export const fetchNdl = async (isbn: string): Promise<BookInfo | null> => {
  const res = await fetchWithTimeout(`${NDL_OPENSEARCH_QUERY}${isbn}`, NDL_REQUEST_TIMEOUT_MS)
  if (!res.ok) {
    throw new Error(`国立国会図書館サーチAPIの呼び出しに失敗しました。status: ${res.status}`)
  }

  const xml = await res.text()
  const item = xml.match(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/)?.[1]
  if (!item) {
    return null
  }

  const baseTitle = extractTagText(item, 'dc:title') ?? extractTagText(item, 'title')
  if (!baseTitle) {
    return null
  }
  const volume = extractTagText(item, 'dcndl:volume')
  const title = volume && !baseTitle.includes(volume) ? `${baseTitle} ${volume}` : baseTitle

  return {
    title,
    imageUrl: await fetchNdlThumbnailUrl(isbn),
  }
}

export type LookupResult =
  | { status: 'found'; book: Required<Pick<BookInfo, 'title'>> & BookInfo }
  | { status: 'notFound' }
  | { status: 'error' }

/**
 * 複数の外部APIから書籍情報を並列に取得し、項目ごとに優先順位をつけてマージする
 * 優先順位: Google Books → OpenBD → 国立国会図書館サーチ
 * @param {string} isbn ISBN-13
 * @returns {Promise<LookupResult>} すべてのAPIでエラーになった場合は status: 'error'
 */
export const lookupBookInfo = async (isbn: string): Promise<LookupResult> => {
  const sources = [
    { name: 'Google Books', fetcher: fetchGoogleBooks },
    { name: 'OpenBD', fetcher: fetchOpenBD },
    { name: '国立国会図書館サーチ', fetcher: fetchNdl },
  ]
  const results = await Promise.allSettled(sources.map(({ fetcher }) => fetcher(isbn)))

  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.error(`${sources[index].name}からの書籍情報の取得に失敗しました`, result.reason)
    }
  })

  if (results.every((result) => result.status === 'rejected')) {
    return { status: 'error' }
  }

  const books = results
    .map((result) => (result.status === 'fulfilled' ? result.value : null))
    .filter((book): book is BookInfo => book != null)
  const pick = (key: keyof BookInfo) => books.map((book) => book[key]).find((value) => !!value)

  const title = pick('title')
  if (!title) {
    return { status: 'notFound' }
  }

  return {
    status: 'found',
    book: {
      title,
      description: pick('description') ?? '',
      imageUrl: pick('imageUrl'),
    },
  }
}
