import { fireEvent, render } from '@testing-library/react'
import BookForm from '@/app/books/register/bookForm'
import { user1 } from '../../../../test/__utils__/data/user'

const { searchedBookMock } = vi.hoisted(() => ({
  searchedBookMock: vi.fn().mockImplementation(() => <>searched book component</>),
}))

vi.mock('@/app/books/register/searchedBook', () => ({
  default: searchedBookMock,
}))

describe('book form component', () => {
  const label = 'ISBN（13桁または10桁）を入力してください'
  const errorMessage = 'ISBNが正しくありません。入力内容をご確認ください'

  beforeEach(() => {
    searchedBookMock.mockClear()
  })

  it('正しいISBN-13を入力すると検索結果のコンポーネントが表示される', () => {
    const { getByText, queryByText, getByLabelText } = render(<BookForm userId={user1.id} />)

    const input = getByLabelText(label)
    // 12桁だと表示されない
    fireEvent.change(input, { target: { value: '978477414229' } })
    expect(queryByText('searched book component')).not.toBeInTheDocument()
    expect(queryByText(errorMessage)).not.toBeInTheDocument()
    // 13桁だと表示される
    fireEvent.change(input, { target: { value: '9784774142296' } })
    expect(getByText('searched book component')).toBeInTheDocument()
    expect(searchedBookMock).toHaveBeenLastCalledWith(
      { isbn: '9784774142296', userId: user1.id },
      undefined,
    )
    // 14桁だと表示されず、エラーメッセージが表示される
    fireEvent.change(input, { target: { value: '97847741422961' } })
    expect(queryByText('searched book component')).not.toBeInTheDocument()
    expect(getByText(errorMessage)).toBeInTheDocument()
  })

  it('ハイフン・全角数字を含むISBNも検索できる', () => {
    const { getByText, getByLabelText } = render(<BookForm userId={user1.id} />)

    fireEvent.change(getByLabelText(label), { target: { value: '９７８-４-７７４１-４２２９-６' } })

    expect(getByText('searched book component')).toBeInTheDocument()
    expect(searchedBookMock).toHaveBeenLastCalledWith(
      { isbn: '9784774142296', userId: user1.id },
      undefined,
    )
  })

  it('ISBN-10を入力するとISBN-13に変換して検索する', () => {
    const { getByText, getByLabelText } = render(<BookForm userId={user1.id} />)

    fireEvent.change(getByLabelText(label), { target: { value: '4-7741-4228-x' } })

    expect(getByText('searched book component')).toBeInTheDocument()
    expect(searchedBookMock).toHaveBeenLastCalledWith(
      { isbn: '9784774142289', userId: user1.id },
      undefined,
    )
  })

  it('チェックディジットが正しくない場合はエラーメッセージを表示し、検索しない', () => {
    const { getByText, queryByText, getByLabelText } = render(<BookForm userId={user1.id} />)

    fireEvent.change(getByLabelText(label), { target: { value: '9784774142297' } })

    expect(getByText(errorMessage)).toBeInTheDocument()
    expect(queryByText('searched book component')).not.toBeInTheDocument()
  })
})
