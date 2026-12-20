import { convertIsbn10To13, isValidIsbn10, isValidIsbn13, parseIsbn } from '@/libs/bookInfo/isbn'

describe('isbn', () => {
  describe('isValidIsbn13', () => {
    it.each([
      { isbn: '9784774142296', expected: true },
      { isbn: '9784774142297', expected: false },
      { isbn: '978477414229', expected: false },
      { isbn: '978477414229X', expected: false },
    ])('$isbn は $expected を返す', ({ isbn, expected }) => {
      expect(isValidIsbn13(isbn)).toBe(expected)
    })
  })

  describe('isValidIsbn10', () => {
    it.each([
      { isbn: '4774142298', expected: true },
      { isbn: '477414228X', expected: true },
      { isbn: '4774142299', expected: false },
      { isbn: '47741422X8', expected: false },
      { isbn: '477414229', expected: false },
    ])('$isbn は $expected を返す', ({ isbn, expected }) => {
      expect(isValidIsbn10(isbn)).toBe(expected)
    })
  })

  describe('convertIsbn10To13', () => {
    it.each([
      { isbn10: '4774142298', isbn13: '9784774142296' },
      { isbn10: '477414228X', isbn13: '9784774142289' },
    ])('$isbn10 を $isbn13 に変換する', ({ isbn10, isbn13 }) => {
      expect(convertIsbn10To13(isbn10)).toBe(isbn13)
    })
  })

  describe('parseIsbn', () => {
    it.each([
      { input: '9784774142296', expected: { status: 'valid', isbn13: '9784774142296' } },
      { input: '4774142298', expected: { status: 'valid', isbn13: '9784774142296' } },
      { input: '9784774142297', expected: { status: 'invalid' } },
      { input: '4774142299', expected: { status: 'invalid' } },
      { input: '97847741422967', expected: { status: 'invalid' } },
      // 978/979で始まる10桁はISBN-13の入力途中とみなす
      { input: '9784774142', expected: { status: 'incomplete' } },
      { input: '9794774142', expected: { status: 'incomplete' } },
      { input: '9784', expected: { status: 'incomplete' } },
      { input: '', expected: { status: 'incomplete' } },
    ])('"$input" を解析すると $expected.status になる', ({ input, expected }) => {
      expect(parseIsbn(input)).toEqual(expected)
    })
  })
})
