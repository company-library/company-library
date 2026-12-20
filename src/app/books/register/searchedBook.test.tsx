import { render, screen } from '@testing-library/react'
import useSWR from 'swr'
import type { Mock } from 'vitest'
import SearchedBook from '@/app/books/register/searchedBook'
import { user1 } from '../../../../test/__utils__/data/user'

vi.mock('swr')

const { addRegisterBookDivMock } = vi.hoisted(() => {
  return { addRegisterBookDivMock: vi.fn().mockImplementation(() => <>add book div component</>) }
})

vi.mock('@/app/books/register/addBookDiv', () => ({
  default: addRegisterBookDivMock,
}))

const { registerBookDivMock } = vi.hoisted(() => {
  return {
    registerBookDivMock: vi.fn().mockImplementation(() => <>register book div component</>),
  }
})

vi.mock('@/app/books/register/registerBookDiv', () => ({
  default: registerBookDivMock,
}))

describe('searched book component', () => {
  const swrMock = useSWR as Mock
  const userId = user1.id
  const isbn = '9784774142296'
  const bookTitle = 'testBook'
  const bookDescription = 'テスト書籍の概要'

  const companyBook = { title: bookTitle, _count: { registrationHistories: 1 } }

  /** 1回目: 外部API(lookup)、2回目: 登録済み書籍(searchByIsbn) の順で呼ばれる */
  const mockSwr = (lookup: object, registered: object) => {
    swrMock.mockReturnValueOnce(lookup).mockReturnValueOnce(registered)
  }

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('サーバー経由の外部API検索と登録済み書籍の検索を行う', () => {
    mockSwr({ data: { book: null } }, { data: { book: {} } })

    render(<SearchedBook isbn={isbn} userId={userId} />)

    expect(swrMock).toHaveBeenNthCalledWith(1, `/api/books/lookup?isbn=${isbn}`, expect.anything())
    expect(swrMock).toHaveBeenNthCalledWith(
      2,
      `/api/books/searchByIsbn?isbn=${isbn}`,
      expect.anything(),
    )
  })

  it.each([
    {
      testcase: '外部API',
      lookup: { data: { book: { title: bookTitle, description: '' } } },
      registered: { data: { book: {} } },
    },
    {
      testcase: '登録済書籍',
      lookup: { data: { book: null } },
      registered: { data: { book: companyBook } },
    },
  ])('$testcaseから取得した書籍情報が表示される', ({ lookup, registered }) => {
    mockSwr(lookup, registered)

    render(<SearchedBook isbn={isbn} userId={userId} />)

    expect(screen.getByText('こちらの本でしょうか？')).toBeInTheDocument()
    expect(screen.getByText('testBook')).toBeInTheDocument()
  })

  it('登録済みの書籍の場合は書籍を追加するためのコンポーネントを表示する', () => {
    mockSwr({ data: undefined, isLoading: true }, { data: { book: companyBook } })

    render(<SearchedBook isbn={isbn} userId={userId} />)

    expect(screen.getByText('add book div component')).toBeInTheDocument()
    expect(addRegisterBookDivMock).toBeCalledWith(
      {
        companyBook,
        userId: user1.id,
      },
      undefined,
    )
    expect(registerBookDivMock).not.toBeCalled()
  })

  it.each([
    {
      testcase: '説明・画像あり',
      book: {
        title: bookTitle,
        description: bookDescription,
        imageUrl: 'https://example.com/a.jpg',
      },
      expectedDescription: bookDescription,
      expectedThumbnailUrl: 'https://example.com/a.jpg',
    },
    {
      testcase: '説明・画像なし',
      book: { title: bookTitle },
      expectedDescription: '',
      expectedThumbnailUrl: undefined,
    },
  ])(
    '登録がない書籍の場合は書籍を新規登録するためのコンポーネントを表示する($testcase)',
    ({ book, expectedDescription, expectedThumbnailUrl }) => {
      mockSwr({ data: { book } }, { data: { book: {} } })

      render(<SearchedBook isbn={isbn} userId={userId} />)

      expect(screen.getByText('register book div component')).toBeInTheDocument()
      expect(addRegisterBookDivMock).not.toBeCalled()
      expect(registerBookDivMock).toBeCalledWith(
        {
          defaultTitle: bookTitle,
          defaultDescription: expectedDescription,
          isbn: isbn,
          thumbnailUrl: expectedThumbnailUrl,
          userId: userId,
        },
        undefined,
      )
    },
  )

  it('検索中はその旨のメッセージを表示し、見つからなかった旨は表示しない', () => {
    mockSwr({ data: undefined, isLoading: true }, { data: undefined, isLoading: true })

    render(<SearchedBook isbn={isbn} userId={userId} />)

    expect(screen.getByText('書籍情報を検索中です...')).toBeInTheDocument()
    expect(screen.queryByText('書籍は見つかりませんでした')).not.toBeInTheDocument()
  })

  /** 手入力用の登録コンポーネントが表示されていることを確認する */
  const expectManualRegisterBookDiv = () => {
    expect(screen.getByText('register book div component')).toBeInTheDocument()
    expect(
      screen.getByText(`書籍情報を入力して登録することができます（ISBN: ${isbn}）`),
    ).toBeInTheDocument()
    expect(registerBookDivMock).toBeCalledWith(
      {
        defaultTitle: '',
        defaultDescription: '',
        isbn,
        thumbnailUrl: undefined,
        userId,
      },
      undefined,
    )
    expect(addRegisterBookDivMock).not.toBeCalled()
  }

  it('外部APIの取得に失敗した場合はAPIから返されたエラーメッセージを表示し、手入力で登録できる', () => {
    mockSwr(
      {
        data: {
          errorCode: '502',
          message: '書籍情報の取得に失敗しました。時間をおいて再度お試しください',
        },
      },
      { data: { book: {} } },
    )

    render(<SearchedBook isbn={isbn} userId={userId} />)

    expect(
      screen.getByText('書籍情報の取得に失敗しました。時間をおいて再度お試しください'),
    ).toBeInTheDocument()
    expectManualRegisterBookDiv()
  })

  it('通信エラーの場合は既定のエラーメッセージを表示し、手入力で登録できる', () => {
    mockSwr({ data: undefined, error: new Error('network error') }, { data: { book: {} } })

    render(<SearchedBook isbn={isbn} userId={userId} />)

    expect(screen.getByText('書籍情報の取得に失敗しました')).toBeInTheDocument()
    expectManualRegisterBookDiv()
  })

  it('存在しない書籍の場合は見つからなかった旨のメッセージを表示し、手入力で登録できる', () => {
    mockSwr({ data: { book: null } }, { data: { book: {} } })

    render(<SearchedBook isbn={isbn} userId={userId} />)

    expect(screen.getByText('書籍は見つかりませんでした')).toBeInTheDocument()
    expect(screen.queryByText('こちらの本でしょうか？')).not.toBeInTheDocument()
    expectManualRegisterBookDiv()
  })
})
