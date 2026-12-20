'use client'

import type { FC } from 'react'
import useSWR from 'swr'
import AddBookDiv from '@/app/books/register/addBookDiv'
import RegisterBookDiv from '@/app/books/register/registerBookDiv'
import BookTile from '@/components/bookTile'
import type { BookInfo } from '@/libs/bookInfo/lookupBookInfo'
import fetcher from '@/libs/swr/fetcher'
import type { Book } from '@/models/book'
import { type CustomError, isCustomError } from '@/models/errors'

type SearchedBookProps = {
  isbn: string
  userId: number
}

/**
 * 外部API（Google Books / OpenBD / 国立国会図書館サーチ）から取得した書籍情報を表示するコンポーネント
 * @param {string} isbn
 * @param {number} userId
 * @returns {JSX.Element}
 */
const SearchedBook: FC<SearchedBookProps> = ({ isbn, userId }) => {
  const publicBook = usePublicBookData(isbn)
  const companyBook = useCompanyBook(isbn)

  if (companyBook != null) {
    const book = { title: companyBook.title, imageUrl: companyBook.imageUrl }
    return (
      <>
        <FoundBookDiv book={book} />
        <AddBookDiv companyBook={companyBook} userId={userId} />
      </>
    )
  }

  if (publicBook.status === 'loading') {
    return <p>書籍情報を検索中です...</p>
  }

  if (publicBook.status === 'found') {
    const { title, description, imageUrl: thumbnailUrl } = publicBook.book
    return (
      <>
        <FoundBookDiv book={publicBook.book} />
        <p className="my-2">必要に応じてタイトル・説明を修正してから登録してください</p>
        <RegisterBookDiv
          key={`${isbn}:found`}
          defaultTitle={title}
          defaultDescription={description}
          isbn={isbn}
          thumbnailUrl={thumbnailUrl}
          userId={userId}
        />
      </>
    )
  }

  // 見つからなかった場合・取得に失敗した場合は手入力で登録できるようにする
  const message = publicBook.status === 'error' ? publicBook.message : '書籍は見つかりませんでした'
  return (
    <>
      <p>{message}</p>
      <p className="my-2">書籍情報を入力して登録することができます（ISBN: {isbn}）</p>
      <RegisterBookDiv
        key={`${isbn}:manual`}
        defaultTitle=""
        defaultDescription=""
        isbn={isbn}
        thumbnailUrl={undefined}
        userId={userId}
      />
    </>
  )
}

export default SearchedBook

/** 見つかった書籍を表示するコンポーネント */
const FoundBookDiv = ({ book }: { book: { title: string; imageUrl?: string | null } }) => {
  return (
    <>
      <p>こちらの本でしょうか？</p>
      <div className="my-2 grid grid-cols-1 sm:grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-5">
        <BookTile book={book} />
      </div>
    </>
  )
}

/** 登録済みの書籍を取得する */
const useCompanyBook = (isbn: string) => {
  const { data: companyBookData, error } = useSWR<
    | {
        book: Book & { _count: { registrationHistories: number } }
      }
    | CustomError
  >(`/api/books/searchByIsbn?isbn=${isbn}`, fetcher)
  if (error || isCustomError(companyBookData)) {
    console.error(error)
    return null
  }
  const companyBook = companyBookData?.book

  const exists = !!companyBook?._count && companyBook._count.registrationHistories >= 1
  if (!exists) {
    return null
  }

  return companyBook
}

type PublicBookState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'notFound' }
  | {
      status: 'found'
      book: { title: string; description: string; imageUrl: string | undefined }
    }

/** 公開されている書籍情報を、サーバー経由で外部APIから取得する */
const usePublicBookData = (isbn: string): PublicBookState => {
  const { data, error, isLoading } = useSWR<{ book: BookInfo | null } | CustomError>(
    `/api/books/lookup?isbn=${isbn}`,
    fetcher,
  )

  if (isLoading) {
    return { status: 'loading' }
  }

  if (error || isCustomError(data)) {
    console.error(error ?? data)
    return {
      status: 'error',
      message: isCustomError(data) ? data.message : '書籍情報の取得に失敗しました',
    }
  }

  const title = data?.book?.title
  if (!title) {
    return { status: 'notFound' }
  }

  return {
    status: 'found',
    book: {
      title,
      description: data?.book?.description ?? '',
      imageUrl: data?.book?.imageUrl,
    },
  }
}
