import { addBook, registerBook, registerBookAction } from '@/app/books/register/actions'
import { location1 } from '../../../../test/__utils__/data/location'
import { user1 } from '../../../../test/__utils__/data/user'
import { prismaMock } from '../../../../test/__utils__/libs/prisma/singleton'

const { redirectMock } = vi.hoisted(() => {
  return { redirectMock: vi.fn() }
})

vi.mock('next/navigation', () => ({
  redirect: redirectMock,
}))

const { notifySlackMock } = vi.hoisted(() => {
  return { notifySlackMock: vi.fn() }
})

vi.mock('@/libs/slack/webhook', () => ({
  notifySlack: notifySlackMock,
}))

vi.mock('@/libs/vercel/downloadAndPutImage', () => ({
  downloadAndPutImage: async (imageUrl: string | undefined, isbn: string) => {
    if (imageUrl) {
      return `https://example.com/books/${isbn}/internal/cover.jpg`
    }
    return undefined
  },
}))

describe('server actions', () => {
  const bookId = 1
  const title = 'testBook'
  const description = 'テスト書籍の概要'
  const isbn = '9784774142296'
  const userId = user1.id
  const locationId = location1.id

  const mockCreateSuccess = (imageUrl: string | null = null) => {
    prismaMock.$transaction.mockImplementationOnce((callback) => callback(prismaMock))
    prismaMock.book.create.mockResolvedValueOnce({
      id: bookId,
      title,
      description,
      isbn,
      imageUrl,
      createdAt: new Date(),
    })
    prismaMock.registrationHistory.create.mockResolvedValueOnce({
      id: 1,
      bookId,
      userId,
      locationId,
      createdAt: new Date(),
    })
  }

  describe('registerBook function', () => {
    it('書籍と登録履歴の追加ができる', async () => {
      mockCreateSuccess('https://example.com/books/9784774142296/internal/cover.jpg')

      const result = await registerBook(
        title,
        description,
        isbn,
        `https://example.com/books/${isbn}/external/cover.jpg`,
        locationId,
        userId,
      )

      expect(result).toBeUndefined()
      expect(prismaMock.book.create).toBeCalledWith({
        data: {
          title,
          description,
          isbn,
          imageUrl: `https://example.com/books/${isbn}/internal/cover.jpg`,
        },
      })
      expect(prismaMock.registrationHistory.create).toBeCalledWith({
        data: {
          bookId,
          userId,
          locationId,
        },
      })
      expect(notifySlackMock).toBeCalledWith(`「${title}」という書籍が登録されました。`)
      expect(redirectMock).toBeCalledWith(`/books/${bookId}`)
    })

    it('手入力（画像なし・説明なし）でも登録でき、タイトル・説明の前後の空白は除去される', async () => {
      mockCreateSuccess()

      const result = await registerBook(`  ${title}  `, '  ', isbn, undefined, locationId, userId)

      expect(result).toBeUndefined()
      expect(prismaMock.book.create).toBeCalledWith({
        data: {
          title,
          description: '',
          isbn,
          imageUrl: undefined,
        },
      })
      expect(notifySlackMock).toBeCalledWith(`「${title}」という書籍が登録されました。`)
      expect(redirectMock).toBeCalledWith(`/books/${bookId}`)
    })

    it.each([
      { testcase: 'タイトルが空', args: { title: '' }, message: 'タイトルを入力してください' },
      {
        testcase: 'タイトルが空白のみ',
        args: { title: ' 　 ' },
        message: 'タイトルを入力してください',
      },
      {
        testcase: 'タイトルが255文字を超える',
        args: { title: 'a'.repeat(256) },
        message: 'タイトルは255文字以内で入力してください',
      },
      {
        testcase: '説明が5000文字を超える',
        args: { description: 'a'.repeat(5001) },
        message: '説明は5000文字以内で入力してください',
      },
      {
        testcase: 'ISBNが不正',
        args: { isbn: '9784774142297' },
        message: 'ISBNが正しくありません',
      },
      {
        testcase: '保管場所が未選択',
        args: { locationId: 0 },
        message: '保管場所を選択してください',
      },
      {
        testcase: 'ユーザーIDが不正',
        args: { userId: Number.NaN },
        message: 'ユーザー情報が正しくありません',
      },
    ])('入力値が不正な場合はエラーを返し、登録しない($testcase)', async ({ args, message }) => {
      const input = { title, description, isbn, locationId, userId, ...args }

      const result = await registerBook(
        input.title,
        input.description,
        input.isbn,
        undefined,
        input.locationId,
        input.userId,
      )

      expect(result).toBeInstanceOf(Error)
      expect(result?.message).toBe(message)
      expect(prismaMock.$transaction).not.toBeCalled()
      expect(prismaMock.book.create).not.toBeCalled()
      expect(notifySlackMock).not.toBeCalled()
      expect(redirectMock).not.toBeCalled()
    })

    it('タイトルは255文字まで登録できる', async () => {
      mockCreateSuccess()
      const longTitle = 'a'.repeat(255)

      const result = await registerBook(longTitle, description, isbn, undefined, locationId, userId)

      expect(result).toBeUndefined()
      expect(prismaMock.book.create).toBeCalledWith(
        expect.objectContaining({ data: expect.objectContaining({ title: longTitle }) }),
      )
    })

    it('書籍の追加に失敗した場合はエラーを返す', async () => {
      const error = new Error('error has occurred')
      prismaMock.$transaction.mockImplementationOnce((callback) => callback(prismaMock))
      prismaMock.book.create.mockRejectedValueOnce(error)
      const errorMock = vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await registerBook(title, description, isbn, undefined, locationId, userId)

      expect(result).toBeInstanceOf(Error)
      expect(result?.message).toBe('書籍の登録に失敗しました。もう一度試してみてください。')
      expect(prismaMock.registrationHistory.create).not.toBeCalled()
      expect(errorMock).toBeCalledWith(error)
      expect(notifySlackMock).not.toBeCalled()
      expect(redirectMock).not.toBeCalled()
    })

    it('登録履歴の追加に失敗した場合はエラーを返す', async () => {
      const error = new Error('error has occurred')
      prismaMock.$transaction.mockImplementationOnce((callback) => callback(prismaMock))
      prismaMock.book.create.mockResolvedValueOnce({
        id: bookId,
        title,
        description,
        isbn,
        imageUrl: null,
        createdAt: new Date(),
      })
      prismaMock.registrationHistory.create.mockRejectedValueOnce(error)
      const errorMock = vi.spyOn(console, 'error').mockImplementation(() => {})

      const result = await registerBook(title, description, isbn, undefined, locationId, userId)

      expect(result).toBeInstanceOf(Error)
      expect(result?.message).toBe('書籍の登録に失敗しました。もう一度試してみてください。')
      expect(prismaMock.registrationHistory.create).toBeCalledWith({
        data: { bookId, userId, locationId },
      })
      expect(errorMock).toBeCalledWith(error)
      expect(notifySlackMock).not.toBeCalled()
      expect(redirectMock).not.toBeCalled()
    })
  })

  describe('registerBookAction function', () => {
    const createFormData = (values: Record<string, string>) => {
      const formData = new FormData()
      for (const [key, value] of Object.entries(values)) {
        formData.set(key, value)
      }
      return formData
    }

    it('フォームの値で書籍を登録する', async () => {
      mockCreateSuccess('https://example.com/books/9784774142296/internal/cover.jpg')

      const result = await registerBookAction(
        { error: null },
        createFormData({
          title,
          description,
          isbn,
          thumbnailUrl: `https://example.com/books/${isbn}/external/cover.jpg`,
          locationId: String(locationId),
          userId: String(userId),
        }),
      )

      expect(result).toEqual({ error: null })
      expect(prismaMock.book.create).toBeCalledWith({
        data: {
          title,
          description,
          isbn,
          imageUrl: `https://example.com/books/${isbn}/internal/cover.jpg`,
        },
      })
      expect(redirectMock).toBeCalledWith(`/books/${bookId}`)
    })

    it('画像URLが空の場合は画像なしで登録する', async () => {
      mockCreateSuccess()

      await registerBookAction(
        { error: null },
        createFormData({
          title,
          description: '',
          isbn,
          thumbnailUrl: '',
          locationId: String(locationId),
          userId: String(userId),
        }),
      )

      expect(prismaMock.book.create).toBeCalledWith({
        data: { title, description: '', isbn, imageUrl: undefined },
      })
    })

    it('入力値が不正な場合はエラーメッセージを返す', async () => {
      const result = await registerBookAction(
        { error: null },
        createFormData({ title: '', description: '', isbn, userId: String(userId) }),
      )

      expect(result).toEqual({
        error: 'タイトルを入力してください\n保管場所を選択してください',
      })
      expect(prismaMock.book.create).not.toBeCalled()
      expect(redirectMock).not.toBeCalled()
    })
  })

  describe('addBook function', () => {
    it('登録履歴の追加ができる', async () => {
      const bookId = 1
      const userId = user1.id
      const locationId = location1.id
      prismaMock.registrationHistory.create.mockResolvedValueOnce({
        id: 1,
        bookId,
        userId,
        locationId,
        createdAt: new Date(),
      })

      const result = await addBook(bookId, userId, locationId)

      expect(result).toBeUndefined()
      expect(prismaMock.registrationHistory.create).toBeCalledWith({
        data: {
          bookId,
          userId,
          locationId,
        },
      })
      expect(redirectMock).toBeCalled()
    })

    it('登録履歴の追加に失敗した場合はエラーをスローする', async () => {
      const bookId = 1
      const userId = user1.id
      const locationId = location1.id
      const error = new Error('error has occurred')
      prismaMock.registrationHistory.create.mockRejectedValueOnce(error)
      const errorMock = vi.spyOn(console, 'error').mockImplementation(() => {})

      await expect(addBook(bookId, userId, locationId)).rejects.toThrow(
        'Registration creation failed',
      )

      expect(prismaMock.registrationHistory.create).toBeCalledWith({
        data: {
          bookId,
          userId,
          locationId,
        },
      })
      expect(redirectMock).not.toBeCalled()
      expect(errorMock).toBeCalledWith(error)
    })
  })
})
