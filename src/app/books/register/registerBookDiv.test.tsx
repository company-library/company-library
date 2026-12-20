import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import RegisterBookDiv from '@/app/books/register/registerBookDiv'
import { user1 } from '../../../../test/__utils__/data/user'

const registerBookActionMock = vi.hoisted(() => vi.fn())

vi.mock('@/app/books/register/actions', () => ({
  registerBookAction: registerBookActionMock,
}))

const { useSWRMock } = vi.hoisted(() => ({ useSWRMock: vi.fn() }))

vi.mock('swr', () => ({
  default: useSWRMock,
}))

describe('register book div component', () => {
  const isbn = '9784774142296'
  const thumbnailUrl = 'https://example.com/test.jpg'
  const userId = user1.id

  beforeEach(() => {
    registerBookActionMock.mockReset()
    registerBookActionMock.mockResolvedValue({ error: null })
    useSWRMock.mockReturnValue({
      data: { locations: [{ id: 1, name: 'テスト場所' }] },
      error: null,
    })
  })

  /** server action に渡された FormData を取得する */
  const lastFormData = (): FormData => registerBookActionMock.mock.lastCall?.[1]

  it('取得した書籍情報を初期値として表示し、そのまま登録できる', async () => {
    render(
      <RegisterBookDiv
        defaultTitle="testBook"
        defaultDescription="テスト書籍の概要"
        isbn={isbn}
        thumbnailUrl={thumbnailUrl}
        userId={userId}
      />,
    )

    expect(screen.getByLabelText('タイトル（必須）')).toHaveValue('testBook')
    expect(screen.getByLabelText('説明（任意）')).toHaveValue('テスト書籍の概要')
    expect(registerBookActionMock).not.toBeCalled()

    fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: '登録する' }))

    await waitFor(() => {
      expect(registerBookActionMock).toBeCalledTimes(1)
    })
    const formData = lastFormData()
    expect(formData.get('title')).toBe('testBook')
    expect(formData.get('description')).toBe('テスト書籍の概要')
    expect(formData.get('isbn')).toBe(isbn)
    expect(formData.get('thumbnailUrl')).toBe(thumbnailUrl)
    expect(formData.get('locationId')).toBe('1')
    expect(formData.get('userId')).toBe(String(userId))
  })

  it('タイトル・説明を編集してから登録できる', async () => {
    render(
      <RegisterBookDiv
        defaultTitle="testBook"
        defaultDescription="テスト書籍の概要"
        isbn={isbn}
        thumbnailUrl={thumbnailUrl}
        userId={userId}
      />,
    )

    fireEvent.change(screen.getByLabelText('タイトル（必須）'), {
      target: { value: '編集後のタイトル' },
    })
    fireEvent.change(screen.getByLabelText('説明（任意）'), {
      target: { value: '編集後の説明' },
    })
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: '登録する' }))

    await waitFor(() => {
      expect(registerBookActionMock).toBeCalledTimes(1)
    })
    expect(lastFormData().get('title')).toBe('編集後のタイトル')
    expect(lastFormData().get('description')).toBe('編集後の説明')
  })

  it('手入力の場合は画像なしで登録できる', async () => {
    render(
      <RegisterBookDiv
        defaultTitle=""
        defaultDescription=""
        isbn={isbn}
        thumbnailUrl={undefined}
        userId={userId}
      />,
    )

    fireEvent.change(screen.getByLabelText('タイトル（必須）'), {
      target: { value: '手入力のタイトル' },
    })
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: '登録する' }))

    await waitFor(() => {
      expect(registerBookActionMock).toBeCalledTimes(1)
    })
    expect(lastFormData().get('title')).toBe('手入力のタイトル')
    expect(lastFormData().get('description')).toBe('')
    expect(lastFormData().get('thumbnailUrl')).toBe('')
  })

  it.each([
    { testcase: 'タイトルが空', title: '', locationId: '1' },
    { testcase: 'タイトルが空白のみ', title: '   ', locationId: '1' },
    { testcase: '保管場所が未選択', title: 'testBook', locationId: null },
  ])('$testcaseの場合は登録ボタンが押せない', ({ title, locationId }) => {
    render(
      <RegisterBookDiv
        defaultTitle={title}
        defaultDescription=""
        isbn={isbn}
        thumbnailUrl={undefined}
        userId={userId}
      />,
    )

    if (locationId) {
      fireEvent.change(screen.getByRole('combobox'), { target: { value: locationId } })
    }

    expect(screen.getByRole('button', { name: '登録する' })).toBeDisabled()
  })

  it('登録に失敗した場合はエラーメッセージを表示し、入力値を保持する', async () => {
    registerBookActionMock.mockResolvedValueOnce({
      error: '書籍の登録に失敗しました。もう一度試してみてください。',
    })
    render(
      <RegisterBookDiv
        defaultTitle=""
        defaultDescription=""
        isbn={isbn}
        thumbnailUrl={undefined}
        userId={userId}
      />,
    )

    fireEvent.change(screen.getByLabelText('タイトル（必須）'), {
      target: { value: '手入力のタイトル' },
    })
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: '登録する' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      '書籍の登録に失敗しました。もう一度試してみてください。',
    )
    expect(screen.getByLabelText('タイトル（必須）')).toHaveValue('手入力のタイトル')
  })

  it('保管場所の取得に失敗した場合はエラーメッセージを表示する', () => {
    useSWRMock.mockReturnValue({ data: undefined, error: new Error('error') })

    render(
      <RegisterBookDiv
        defaultTitle=""
        defaultDescription=""
        isbn={isbn}
        thumbnailUrl={undefined}
        userId={userId}
      />,
    )

    expect(screen.getByText('保管場所の取得に失敗しました')).toBeInTheDocument()
  })
})
