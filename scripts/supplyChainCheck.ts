/**
 * 依存関係更新PRのサプライチェーンリスク判定スクリプト
 *
 * PRのベースとヘッドを比較し、次の観点で「人間による確認が必要か」を機械的に判定する。
 *
 * - npm パッケージ（yarn.lock の差分）
 *   - 新規に追加されたパッケージ
 *   - install ライフサイクルスクリプト（preinstall / install / postinstall）の追加・変更
 *   - 公開者（_npmUser）の変更
 *   - メンテナーの追加
 *   - 前バージョンにあった provenance（署名付きビルド証明）の消失
 * - GitHub Actions（.github 配下のワークフローの差分）
 *   - フルコミットSHAで固定されているか
 *   - SHA がコメントのタグの指すコミットと一致するか
 *
 * 外部パッケージに依存せず、Node.js の型ストリップ機能でそのまま実行できる
 * （`node scripts/supplyChainCheck.ts --base <sha> --head <sha>`）。
 * そのため、Enum など型ストリップで扱えない構文は使わないこと。
 */
import { execFileSync } from 'node:child_process'
import { appendFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

export type Severity = 'review' | 'info'

export type Finding = {
  severity: Severity
  message: string
}

export type PackageChange = {
  name: string
  version: string
  previousVersion: string | null
}

export type VersionMetadata = {
  // trustedPublisher は、CI から OIDC で公開（trusted publishing）された場合にだけ付く
  _npmUser?: { name?: string; trustedPublisher?: unknown }
  maintainers?: { name?: string }[]
  scripts?: Record<string, string>
  dist?: { attestations?: unknown }
}

export type ActionRef = {
  file: string
  action: string
  ref: string
  tag: string | null
}

export type PackageResult = {
  change: PackageChange
  findings: Finding[]
}

export type ActionResult = {
  actionRef: ActionRef
  findings: Finding[]
}

export const REPORT_MARKER = '<!-- supply-chain-check -->'

const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'] as const

const RESOLUTION_RE = /^ {2}resolution: "(.+)@npm:([^"]+)"$/
const PACKAGE_NAME_RE = /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*$/i
const COMMIT_SHA_RE = /^[0-9a-f]{40}$/
const ACTION_REPO_RE = /^[\w.-]+\/[\w.-]+$/
const TAG_RE = /^[\w.+/-]+$/
const USES_RE = /^\+\s*(?:-\s*)?uses:\s*['"]?([^@\s'"]+)@([^\s'"#]+)['"]?\s*(?:#\s*(\S+))?/

/**
 * yarn.lock（Yarn Berry 形式）から npm プロトコルで解決されたパッケージを抽出する
 */
export const parseLockfileResolutions = (lockfile: string): Map<string, Set<string>> => {
  const resolutions = new Map<string, Set<string>>()
  for (const line of lockfile.split('\n')) {
    const match = RESOLUTION_RE.exec(line)
    if (!match) continue
    const [, name, version] = match
    const versions = resolutions.get(name) ?? new Set<string>()
    versions.add(version)
    resolutions.set(name, versions)
  }
  return resolutions
}

/**
 * semver 形式のバージョンを比較する（a < b なら負、a > b なら正）
 */
export const compareVersions = (a: string, b: string): number => {
  const [aMain, aPre] = splitPrerelease(a)
  const [bMain, bPre] = splitPrerelease(b)
  const aParts = aMain.split('.').map(Number)
  const bParts = bMain.split('.').map(Number)
  for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
    const diff = (aParts[i] ?? 0) - (bParts[i] ?? 0)
    if (diff !== 0) return diff
  }
  if (aPre === bPre) return 0
  // プレリリースなしの方が新しい（1.0.0-beta < 1.0.0）
  if (aPre === null) return 1
  if (bPre === null) return -1
  return aPre.localeCompare(bPre, 'en', { numeric: true })
}

const splitPrerelease = (version: string): [string, string | null] => {
  const index = version.indexOf('-')
  return index === -1 ? [version, null] : [version.slice(0, index), version.slice(index + 1)]
}

const highestVersion = (versions: string[]): string | null =>
  versions.length === 0 ? null : [...versions].sort(compareVersions)[versions.length - 1]

/**
 * ベースとヘッドの yarn.lock を比較し、追加・更新されたパッケージを列挙する
 */
export const diffResolutions = (
  base: Map<string, Set<string>>,
  head: Map<string, Set<string>>,
): PackageChange[] => {
  const changes: PackageChange[] = []
  for (const [name, headVersions] of head) {
    const baseVersions = base.get(name) ?? new Set<string>()
    for (const version of headVersions) {
      if (baseVersions.has(version)) continue
      // 比較対象には、今回の更新でなくなったバージョンを優先して使う
      const removed = [...baseVersions].filter((v) => !headVersions.has(v))
      const previousVersion = highestVersion(removed) ?? highestVersion([...baseVersions])
      changes.push({ name, version, previousVersion })
    }
  }
  return changes.sort(
    (a, b) => a.name.localeCompare(b.name) || compareVersions(a.version, b.version),
  )
}

/**
 * npm レジストリのメタデータから、パッケージ更新のリスク要因を判定する
 */
export const evaluatePackage = (
  change: PackageChange,
  next: VersionMetadata,
  previous: VersionMetadata | null,
): Finding[] => {
  const findings: Finding[] = []

  if (change.previousVersion === null) {
    findings.push({
      severity: 'review',
      message: '新規に追加されたパッケージです（パッケージ名の偽装などがないか確認してください）',
    })
  }

  for (const key of INSTALL_SCRIPTS) {
    const script = next.scripts?.[key]
    if (!script) continue
    if (previous?.scripts?.[key] === script) {
      findings.push({ severity: 'info', message: `既存の ${key} スクリプトがあります（変更なし）` })
    } else {
      const verb = previous?.scripts?.[key] ? 'が変更されました' : 'が追加されました'
      findings.push({
        severity: 'review',
        message: `${key} スクリプト${verb}: \`${truncate(script, 200)}\``,
      })
    }
  }

  if (previous) {
    const previousMaintainers = new Set(previous.maintainers?.map((m) => m.name) ?? [])

    // 既存メンテナーのアカウントが乗っ取られて公開されるケースもあるため、
    // メンテナー間の交代でも要確認とし、判断材料として既存メンテナーかどうかを併記する
    const previousPublisher = previous._npmUser?.name
    const nextPublisher = next._npmUser?.name
    // 個人アカウントでの手動公開から trusted publishing（provenance 付き）への移行は、
    // 公開経路が検証可能になる安全側の変化なので、要確認ではなく情報として扱う
    const isMovedToTrustedPublishing =
      !previous._npmUser?.trustedPublisher &&
      !!next._npmUser?.trustedPublisher &&
      !!next.dist?.attestations
    if (previousPublisher && nextPublisher && previousPublisher !== nextPublisher) {
      if (isMovedToTrustedPublishing) {
        findings.push({
          severity: 'info',
          message: `trusted publishing（provenance 付き）に移行しました（${previousPublisher} → ${nextPublisher}）`,
        })
      } else {
        const note = previousMaintainers.has(nextPublisher)
          ? '前のバージョンからのメンテナー'
          : '前のバージョンのメンテナーにいないアカウント'
        findings.push({
          severity: 'review',
          message: `公開者が変わりました（${previousPublisher} → ${nextPublisher}、${note}）`,
        })
      }
    }

    const addedMaintainers = (next.maintainers ?? [])
      .map((m) => m.name)
      .filter((name): name is string => !!name && !previousMaintainers.has(name))
    if (addedMaintainers.length > 0) {
      findings.push({
        severity: 'review',
        message: `メンテナーが追加されました: ${addedMaintainers.join(', ')}`,
      })
    }

    if (previous.dist?.attestations && !next.dist?.attestations) {
      findings.push({
        severity: 'review',
        message: '前のバージョンにあった provenance（署名付きビルド証明）がありません',
      })
    }
  }

  return findings
}

const truncate = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text

/**
 * unified diff から、追加された `uses:` 行（GitHub Actions の参照）を抽出する
 */
export const parseAddedActionRefs = (diff: string): ActionRef[] => {
  const refs = new Map<string, ActionRef>()
  let file = ''
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ ')) {
      file = line.replace(/^\+\+\+ (b\/)?/, '')
      continue
    }
    const match = USES_RE.exec(line)
    if (!match) continue
    const [, action, ref, tag] = match
    // ローカルアクションと Docker イメージ参照は対象外
    if (action.startsWith('./') || action.startsWith('docker://')) continue
    const key = `${action}@${ref}#${tag ?? ''}`
    if (!refs.has(key)) refs.set(key, { file, action, ref, tag: tag ?? null })
  }
  return [...refs.values()]
}

/** アクション名（owner/repo/path）からリポジトリ名（owner/repo）を取り出す */
export const actionRepository = (action: string): string => action.split('/').slice(0, 2).join('/')

/**
 * GitHub Actions の参照が、フルコミットSHAかつタグと一致しているかを判定する
 *
 * @param tagShas 上流でタグが指すコミットSHAの一覧（取得失敗時は null）
 */
export const evaluateActionRef = (actionRef: ActionRef, tagShas: string[] | null): Finding[] => {
  if (!COMMIT_SHA_RE.test(actionRef.ref)) {
    return [
      {
        severity: 'review',
        message: `フルコミットSHAで固定されていません（\`${actionRef.ref}\`）`,
      },
    ]
  }
  if (!actionRef.tag) {
    return [
      {
        severity: 'review',
        message: 'タグのコメントがないため、SHA とタグの対応を検証できません',
      },
    ]
  }
  if (tagShas === null) {
    return [{ severity: 'review', message: `タグ \`${actionRef.tag}\` の取得に失敗しました` }]
  }
  if (tagShas.length === 0) {
    return [
      { severity: 'review', message: `上流リポジトリにタグ \`${actionRef.tag}\` が見つかりません` },
    ]
  }
  if (!tagShas.includes(actionRef.ref)) {
    return [
      {
        severity: 'review',
        message: `SHA がタグ \`${actionRef.tag}\` の指すコミット（${tagShas.join(', ')}）と一致しません`,
      },
    ]
  }
  return []
}

const hasReviewFinding = (findings: Finding[]): boolean =>
  findings.some((finding) => finding.severity === 'review')

/**
 * 判定結果から PR コメント用の Markdown を組み立てる
 */
export const buildReport = (
  packages: PackageResult[],
  actions: ActionResult[],
): { markdown: string; needsReview: boolean } => {
  const reviewPackages = packages.filter((p) => hasReviewFinding(p.findings))
  const reviewActions = actions.filter((a) => hasReviewFinding(a.findings))
  const needsReview = reviewPackages.length > 0 || reviewActions.length > 0

  const lines: string[] = [REPORT_MARKER, '## サプライチェーンリスク判定', '']

  lines.push(
    needsReview
      ? '**判定: ⚠️ 人間による確認が必要です**（`needs-human-review` ラベルを付与しました）'
      : '**判定: ✅ 機械的に検知できるリスク要因は見つかりませんでした**',
    '',
    `対象: npm パッケージ ${packages.length} 件 / GitHub Actions ${actions.length} 件`,
    '',
  )

  if (reviewPackages.length > 0) {
    lines.push('### 要確認: npm パッケージ', '', '| パッケージ | 変更 | 内容 |', '|---|---|---|')
    // プラットフォーム別バイナリなど、バージョン変更と検知内容が同じものは1行にまとめる
    const groups = new Map<string, { names: string[]; versionChange: string; findings: string }>()
    for (const { change, findings } of reviewPackages) {
      const versionChange = formatVersionChange(change)
      const formattedFindings = formatFindings(findings)
      const key = `${versionChange}\n${formattedFindings}`
      const group = groups.get(key) ?? { names: [], versionChange, findings: formattedFindings }
      group.names.push(`\`${change.name}\``)
      groups.set(key, group)
    }
    for (const { names, versionChange, findings } of groups.values()) {
      lines.push(`| ${names.join('<br>')} | ${versionChange} | ${findings} |`)
    }
    lines.push('')
  }

  if (reviewActions.length > 0) {
    lines.push('### 要確認: GitHub Actions', '', '| アクション | 参照 | 内容 |', '|---|---|---|')
    for (const { actionRef, findings } of reviewActions) {
      lines.push(
        `| \`${actionRef.action}\` | \`${actionRef.ref}\`${actionRef.tag ? ` (${actionRef.tag})` : ''} | ${formatFindings(findings)} |`,
      )
    }
    lines.push('')
  }

  const okPackages = packages.filter((p) => !hasReviewFinding(p.findings))
  const okActions = actions.filter((a) => !hasReviewFinding(a.findings))
  if (okPackages.length > 0 || okActions.length > 0) {
    lines.push('<details>', '<summary>問題が見つからなかった項目</summary>', '')
    for (const { change, findings } of okPackages) {
      const notes = findings.map((f) => f.message).join(' / ')
      lines.push(
        `- \`${change.name}\` ${formatVersionChange(change)}${notes ? `（${notes}）` : ''}`,
      )
    }
    for (const { actionRef } of okActions) {
      lines.push(
        `- \`${actionRef.action}\` \`${actionRef.ref}\` (${actionRef.tag}): SHA とタグの一致を確認`,
      )
    }
    lines.push('', '</details>', '')
  }

  lines.push(
    '<details>',
    '<summary>この判定でわかること・わからないこと</summary>',
    '',
    '- 判定するもの: 新規パッケージ、install スクリプトの追加・変更、公開者の変更、メンテナーの追加、provenance の消失、Actions の SHA 固定とタグとの一致',
    '- 判定しないもの: パッケージのコードの中身、既知の脆弱性（`yarnAudit` と `dependency-review` が担当）、公開日時（`renovate.json` の `minimumReleaseAge` と `.yarnrc.yml` の `npmMinimalAgeGate` で担保）',
    '- install スクリプトは `.yarnrc.yml` の `enableScripts: false` により実行されません。それでも追加・変更は乗っ取りの兆候になりうるため、要確認としています',
    '',
    '</details>',
  )

  return { markdown: lines.join('\n'), needsReview }
}

const formatVersionChange = (change: PackageChange): string =>
  change.previousVersion
    ? `${change.previousVersion} → ${change.version}`
    : `（新規） ${change.version}`

const formatFindings = (findings: Finding[]): string =>
  findings
    .filter((f) => f.severity === 'review')
    .map((f) => f.message.replaceAll('|', '\\|'))
    .join('<br>')

/* ---------------------------------------------------------------------------
 * ここから下は CLI として実行したときの処理（外部との通信を含む）
 * ------------------------------------------------------------------------- */

const git = (args: string[]): string =>
  execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 })

const gitShowOrEmpty = (revision: string, path: string): string => {
  try {
    return git(['show', `${revision}:${path}`])
  } catch {
    // ファイルが存在しない場合は空として扱う
    return ''
  }
}

const fetchVersionMetadata = async (name: string, version: string): Promise<VersionMetadata> => {
  if (!PACKAGE_NAME_RE.test(name)) {
    throw new Error(`パッケージ名の形式が不正です: ${name}`)
  }
  const url = `https://registry.npmjs.org/${name.replaceAll('/', '%2f')}/${encodeURIComponent(version)}`
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      if (!response.ok) {
        throw new Error(`npm レジストリが ${response.status} を返しました: ${name}@${version}`)
      }
      return (await response.json()) as VersionMetadata
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

const fetchTagShas = (repository: string, tag: string): string[] | null => {
  if (!ACTION_REPO_RE.test(repository) || !TAG_RE.test(tag)) return null
  try {
    const output = execFileSync(
      'git',
      [
        'ls-remote',
        `https://github.com/${repository}.git`,
        `refs/tags/${tag}`,
        `refs/tags/${tag}^{}`,
      ],
      { encoding: 'utf8', timeout: 30_000 },
    )
    return output
      .split('\n')
      .map((line) => line.split('\t')[0])
      .filter((sha) => COMMIT_SHA_RE.test(sha))
  } catch {
    return null
  }
}

const mapWithConcurrency = async <T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> => {
  const results: R[] = new Array(items.length)
  let index = 0
  const worker = async () => {
    while (index < items.length) {
      const current = index++
      results[current] = await fn(items[current])
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker))
  return results
}

const evaluateChange = async (change: PackageChange): Promise<PackageResult> => {
  try {
    const [next, previous] = await Promise.all([
      fetchVersionMetadata(change.name, change.version),
      change.previousVersion ? fetchVersionMetadata(change.name, change.previousVersion) : null,
    ])
    return { change, findings: evaluatePackage(change, next, previous) }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return {
      change,
      findings: [{ severity: 'review', message: `メタデータの取得に失敗しました（${reason}）` }],
    }
  }
}

const writeGithubOutput = (values: Record<string, string>) => {
  const outputPath = process.env.GITHUB_OUTPUT
  if (!outputPath) return
  appendFileSync(
    outputPath,
    Object.entries(values)
      .map(([key, value]) => `${key}=${value}\n`)
      .join(''),
  )
}

const main = async () => {
  const { values } = parseArgs({
    options: {
      base: { type: 'string' },
      head: { type: 'string', default: 'HEAD' },
      output: { type: 'string' },
    },
  })
  if (!values.base) {
    console.error(
      '使い方: node scripts/supplyChainCheck.ts --base <sha> [--head <sha>] [--output <path>]',
    )
    process.exit(2)
  }

  const head = values.head ?? 'HEAD'
  const mergeBase = git(['merge-base', values.base, head]).trim()

  const changes = diffResolutions(
    parseLockfileResolutions(gitShowOrEmpty(mergeBase, 'yarn.lock')),
    parseLockfileResolutions(gitShowOrEmpty(head, 'yarn.lock')),
  )
  const packages = await mapWithConcurrency(changes, 8, evaluateChange)

  const actionRefs = parseAddedActionRefs(git(['diff', mergeBase, head, '--', '.github']))
  const actions = actionRefs.map((actionRef) => ({
    actionRef,
    findings: evaluateActionRef(
      actionRef,
      actionRef.tag ? fetchTagShas(actionRepository(actionRef.action), actionRef.tag) : null,
    ),
  }))

  const hasChanges = packages.length > 0 || actions.length > 0
  const { markdown, needsReview } = buildReport(packages, actions)

  if (values.output) writeFileSync(values.output, markdown)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown)
  writeGithubOutput({ has_changes: String(hasChanges), needs_review: String(needsReview) })

  console.log(hasChanges ? markdown : '依存関係・GitHub Actions の変更はありません')
}

if (import.meta.main) {
  await main()
}
