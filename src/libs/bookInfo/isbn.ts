/**
 * ISBN-13のチェックディジットを計算する
 * @param {string} first12 先頭12桁
 * @returns {string} チェックディジット
 */
const calcIsbn13CheckDigit = (first12: string): string => {
  const sum = first12
    .split('')
    .reduce((acc, digit, index) => acc + Number(digit) * (index % 2 === 0 ? 1 : 3), 0)
  return String((10 - (sum % 10)) % 10)
}

/**
 * ISBN-13として正しい形式（13桁の数字かつチェックディジットが正しい）かを判定する
 * @param {string} isbn
 * @returns {boolean}
 */
export const isValidIsbn13 = (isbn: string): boolean => {
  if (!/^\d{13}$/.test(isbn)) {
    return false
  }
  return calcIsbn13CheckDigit(isbn.slice(0, 12)) === isbn[12]
}

/**
 * ISBN-10として正しい形式（9桁の数字+チェックディジット(0-9またはX)が正しい）かを判定する
 * @param {string} isbn
 * @returns {boolean}
 */
export const isValidIsbn10 = (isbn: string): boolean => {
  if (!/^\d{9}[\dX]$/.test(isbn)) {
    return false
  }
  const sum = isbn
    .split('')
    .reduce((acc, char, index) => acc + (char === 'X' ? 10 : Number(char)) * (10 - index), 0)
  return sum % 11 === 0
}

/**
 * ISBN-10をISBN-13に変換する
 * @param {string} isbn10 正しい形式のISBN-10
 * @returns {string} ISBN-13
 */
export const convertIsbn10To13 = (isbn10: string): string => {
  const first12 = `978${isbn10.slice(0, 9)}`
  return `${first12}${calcIsbn13CheckDigit(first12)}`
}

export type IsbnParseResult =
  { status: 'valid'; isbn13: string } | { status: 'invalid' } | { status: 'incomplete' }

/**
 * 入力されたISBN（ハイフン除去・半角化済み）を解析し、ISBN-13に正規化する
 * - 13桁: チェックディジットが正しければそのまま
 * - 10桁: ISBN-10として正しければISBN-13に変換する
 *   （978/979で始まる場合はISBN-13の入力途中とみなす）
 * @param {string} input
 * @returns {IsbnParseResult}
 */
export const parseIsbn = (input: string): IsbnParseResult => {
  if (input.length === 13) {
    return isValidIsbn13(input) ? { status: 'valid', isbn13: input } : { status: 'invalid' }
  }

  if (input.length === 10 && !/^97[89]/.test(input)) {
    return isValidIsbn10(input)
      ? { status: 'valid', isbn13: convertIsbn10To13(input) }
      : { status: 'invalid' }
  }

  if (input.length > 13) {
    return { status: 'invalid' }
  }

  return { status: 'incomplete' }
}
