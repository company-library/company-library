import { NextResponse } from 'next/server'
import { isValidIsbn13 } from '@/libs/bookInfo/isbn'
import { lookupBookInfo } from '@/libs/bookInfo/lookupBookInfo'
import type { CustomError } from '@/models/errors'

/**
 * ISBNから外部API（Google Books / OpenBD / 国立国会図書館サーチ）の書籍情報を取得する
 * 見つからない場合は { book: null } を返す
 */
export async function GET(req: Request) {
  const { searchParams } = new URL(req.url)
  const isbn = searchParams.get('isbn') ?? ''

  if (!isValidIsbn13(isbn)) {
    const customError: CustomError = { errorCode: '400', message: 'ISBNが正しくありません' }
    return NextResponse.json(customError, { status: 400 })
  }

  const result = await lookupBookInfo(isbn)

  if (result.status === 'error') {
    const customError: CustomError = {
      errorCode: '502',
      message: '書籍情報の取得に失敗しました。時間をおいて再度お試しください',
    }
    return NextResponse.json(customError, { status: 502 })
  }

  return NextResponse.json({ book: result.status === 'found' ? result.book : null })
}
