'use client'

import { type ChangeEvent, type FC, useState } from 'react'
import SearchedBook from '@/app/books/register/searchedBook'
import { type IsbnParseResult, parseIsbn } from '@/libs/bookInfo/isbn'
import { formatForSearch } from '@/utils/stringUtils'

type BookFormProps = {
  userId: number
}

/**
 * 書籍登録のための検索フォーム
 * ISBN-13またはISBN-10を受け付け、ISBN-13に正規化して検索する
 * @param {number} userId
 * @returns {JSX.Element}
 * @constructor
 */
const BookForm: FC<BookFormProps> = ({ userId }) => {
  const [parsedIsbn, setParsedIsbn] = useState<IsbnParseResult>({ status: 'incomplete' })

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const formattedIsbn = formatForSearch(event.target.value.replace(/[-ー\s]/g, ''))
    setParsedIsbn(parseIsbn(formattedIsbn))
  }

  return (
    <>
      <form className="mb-6">
        <label>
          ISBN（13桁または10桁）を入力してください
          <input
            type="text"
            onChange={handleChange}
            className="mt-1 block w-72 rounded-md border-2 border-gray-300 shadow-xs"
            defaultValue="9784"
          />
        </label>
        {parsedIsbn.status === 'invalid' && (
          <p className="mt-1 text-sm text-error">
            ISBNが正しくありません。入力内容をご確認ください
          </p>
        )}
      </form>

      {parsedIsbn.status === 'valid' && <SearchedBook isbn={parsedIsbn.isbn13} userId={userId} />}
    </>
  )
}

export default BookForm
