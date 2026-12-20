'use server'

import { redirect } from 'next/navigation'
import * as z from 'zod/v4'
import { isValidIsbn13 } from '@/libs/bookInfo/isbn'
import prisma from '@/libs/prisma/client'
import { notifySlack } from '@/libs/slack/webhook'
import { downloadAndPutImage } from '@/libs/vercel/downloadAndPutImage'

/** タイトルの最大文字数 */
const TITLE_MAX_LENGTH = 255
/** 説明の最大文字数 */
const DESCRIPTION_MAX_LENGTH = 5000

const RegisterBookSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, { error: 'タイトルを入力してください' })
    .max(TITLE_MAX_LENGTH, {
      error: `タイトルは${TITLE_MAX_LENGTH}文字以内で入力してください`,
    }),
  description: z
    .string()
    .trim()
    .max(DESCRIPTION_MAX_LENGTH, {
      error: `説明は${DESCRIPTION_MAX_LENGTH}文字以内で入力してください`,
    }),
  isbn: z.string().refine(isValidIsbn13, { error: 'ISBNが正しくありません' }),
  locationId: z.int({ error: '保管場所を選択してください' }).positive({
    error: '保管場所を選択してください',
  }),
  userId: z.int({ error: 'ユーザー情報が正しくありません' }).positive({
    error: 'ユーザー情報が正しくありません',
  }),
})

/**
 * 書籍登録をするServer Action
 * 入力値を検証し、問題があればErrorオブジェクトを返す（throwしない）
 * 登録に成功した場合は書籍詳細ページへリダイレクトする
 * @param {string} title
 * @param {string} description
 * @param {string} isbn
 * @param {string | undefined} imageUrl
 * @param {number} locationId
 * @param {number} userId
 * @returns {Promise<undefined | Error>} 処理でエラーがあった場合はErrorオブジェクトを返す
 */
export const registerBook = async (
  title: string,
  description: string,
  isbn: string,
  imageUrl: string | undefined,
  locationId: number,
  userId: number,
): Promise<undefined | Error> => {
  const validationResult = RegisterBookSchema.safeParse({
    title,
    description,
    isbn,
    locationId,
    userId,
  })
  if (!validationResult.success) {
    const messages = validationResult.error.issues.map((issue) => issue.message)
    return new Error(messages.join('\n'))
  }
  const data = validationResult.data

  const vercelBlobUrl = await downloadAndPutImage(imageUrl, data.isbn)

  const book = await prisma
    .$transaction(async (tx) => {
      const createdBook = await tx.book.create({
        data: {
          title: data.title,
          description: data.description,
          isbn: data.isbn,
          imageUrl: vercelBlobUrl,
        },
      })
      await tx.registrationHistory.create({
        data: {
          bookId: createdBook.id,
          userId: data.userId,
          locationId: data.locationId,
        },
      })
      return createdBook
    })
    .catch((e) => {
      console.error(e)
      return new Error('書籍の登録に失敗しました。もう一度試してみてください。')
    })
  if (book instanceof Error) {
    return book
  }

  // Slack通知処理の完了を待たない
  notifySlack(`「${data.title}」という書籍が登録されました。`)

  redirect(`/books/${book.id}`)
}

export type RegisterBookState = {
  error: string | null
}

/**
 * useActionState用の書籍登録アクション
 * 登録に成功した場合はリダイレクトされるため、戻り値はエラー時のみ意味を持つ
 */
export const registerBookAction = async (
  _prevState: RegisterBookState,
  formData: FormData,
): Promise<RegisterBookState> => {
  const imageUrl = formData.get('thumbnailUrl')
  const result = await registerBook(
    String(formData.get('title') ?? ''),
    String(formData.get('description') ?? ''),
    String(formData.get('isbn') ?? ''),
    typeof imageUrl === 'string' && imageUrl !== '' ? imageUrl : undefined,
    Number(formData.get('locationId')),
    Number(formData.get('userId')),
  )

  if (result instanceof Error) {
    return { error: result.message }
  }
  return { error: null }
}

/**
 * 書籍追加をするServer Action
 * @param {number} bookId
 * @param {number} userId
 * @param {number} locationId
 * @returns {Promise<void>}
 */
export const addBook = async (
  bookId: number,
  userId: number,
  locationId: number,
): Promise<void> => {
  await prisma.registrationHistory
    .create({ data: { bookId: bookId, userId: userId, locationId: locationId } })
    .catch((e) => {
      console.error(e)
      throw new Error('Registration creation failed')
    })

  redirect(`/books/${bookId}`)
}
