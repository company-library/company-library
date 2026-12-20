'use client'

import { type FC, useActionState, useState } from 'react'
import useSWR from 'swr'
import { registerBookAction } from '@/app/books/register/actions'
import fetcher from '@/libs/swr/fetcher'
import { type CustomError, isCustomError } from '@/models/errors'
import type { Location } from '@/models/location'

type RegisterBookDivProps = {
  defaultTitle: string
  defaultDescription: string
  isbn: string
  thumbnailUrl: string | undefined
  userId: number
}

/**
 * 書籍登録のためのdiv
 * タイトル・説明は初期値（外部APIの取得結果など）を元に編集してから登録できる
 * @param {string} defaultTitle タイトルの初期値
 * @param {string} defaultDescription 説明の初期値
 * @param {string} isbn
 * @param {string | undefined} thumbnailUrl
 * @param {number} userId
 * @returns {JSX.Element}
 * @constructor
 */
const RegisterBookDiv: FC<RegisterBookDivProps> = ({
  defaultTitle,
  defaultDescription,
  isbn,
  thumbnailUrl,
  userId,
}) => {
  // 入力エラー時にフォームがリセットされないよう、入力値は state で管理する
  const [title, setTitle] = useState(defaultTitle)
  const [description, setDescription] = useState(defaultDescription)
  const [selectedLocationId, setSelectedLocationId] = useState<number | null>(null)

  const [state, formAction, isPending] = useActionState(registerBookAction, { error: null })

  const { data: locationsData, error } = useSWR<{ locations: Location[] } | CustomError>(
    '/api/locations',
    fetcher,
  )

  if (error || isCustomError(locationsData)) {
    return <div>保管場所の取得に失敗しました</div>
  }

  const locations = locationsData?.locations || []
  const canSubmit = title.trim() !== '' && selectedLocationId !== null && !isPending

  return (
    <form action={formAction} className="space-y-4">
      <input type="hidden" name="isbn" value={isbn} />
      <input type="hidden" name="thumbnailUrl" value={thumbnailUrl ?? ''} />
      <input type="hidden" name="userId" value={userId} />
      <div>
        <label htmlFor="title-input" className="block text-sm font-medium mb-2">
          タイトル（必須）
        </label>
        <input
          id="title-input"
          name="title"
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="input input-bordered w-full"
          required
        />
      </div>
      <div>
        <label htmlFor="description-input" className="block text-sm font-medium mb-2">
          説明（任意）
        </label>
        <textarea
          id="description-input"
          name="description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="textarea textarea-bordered w-full"
          rows={5}
        />
      </div>
      <div>
        <label htmlFor="location-select" className="block text-sm font-medium mb-2">
          保管場所を選択してください
        </label>
        <select
          id="location-select"
          name="locationId"
          value={selectedLocationId || ''}
          onChange={(e) => setSelectedLocationId(Number(e.target.value))}
          className="select select-bordered w-full"
          required
        >
          <option value="" disabled>
            保管場所を選択
          </option>
          {locations.map((location) => (
            <option key={location.id} value={location.id}>
              {location.name}
            </option>
          ))}
        </select>
      </div>
      {state.error && (
        <p role="alert" className="whitespace-pre-line text-sm text-error">
          {state.error}
        </p>
      )}
      <button type="submit" disabled={!canSubmit} className="btn btn-primary">
        {isPending ? '登録中...' : '登録する'}
      </button>
    </form>
  )
}

export default RegisterBookDiv
