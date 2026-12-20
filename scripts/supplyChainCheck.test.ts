import {
  type ActionRef,
  actionRepository,
  buildReport,
  compareVersions,
  diffResolutions,
  evaluateActionRef,
  evaluatePackage,
  type PackageChange,
  parseAddedActionRefs,
  parseLockfileResolutions,
  REPORT_MARKER,
} from './supplyChainCheck'

const SHA_A = 'a'.repeat(40)
const SHA_B = 'b'.repeat(40)

describe('parseLockfileResolutions', () => {
  it('npm プロトコルで解決されたパッケージを抽出できる', () => {
    const lockfile = [
      '"@next/env@npm:16.5.0":',
      '  version: 16.5.0',
      '  resolution: "@next/env@npm:16.5.0"',
      '',
      '"debug@npm:^4.3.1, debug@npm:^4.4.0":',
      '  resolution: "debug@npm:4.4.1"',
      '',
      '"debug@npm:^3.2.7":',
      '  resolution: "debug@npm:3.2.7"',
    ].join('\n')

    const result = parseLockfileResolutions(lockfile)

    expect(result.get('@next/env')).toEqual(new Set(['16.5.0']))
    expect(result.get('debug')).toEqual(new Set(['4.4.1', '3.2.7']))
  })

  it('patch プロトコルやワークスペースは対象外にする', () => {
    const lockfile = [
      '  resolution: "typescript@patch:typescript@npm%3A7.0.2#optional!builtin<compat/typescript>"',
      '  resolution: "company-library@workspace:."',
    ].join('\n')

    expect(parseLockfileResolutions(lockfile).size).toBe(0)
  })
})

describe('compareVersions', () => {
  it.each([
    ['1.2.3', '1.2.4', -1],
    ['1.10.0', '1.9.0', 1],
    ['2.0.0', '2.0.0', 0],
    ['2.0.0-beta.2', '2.0.0', -1],
    ['2.0.0-beta.10', '2.0.0-beta.2', 1],
  ])('%s と %s を比較できる', (a, b, expected) => {
    expect(Math.sign(compareVersions(a, b))).toBe(expected)
  })
})

describe('diffResolutions', () => {
  it('更新・新規追加されたパッケージを列挙し、削除されたバージョンを前バージョンとする', () => {
    const base = new Map([
      ['next', new Set(['16.5.0'])],
      ['debug', new Set(['3.2.7', '4.4.0'])],
      ['removed', new Set(['1.0.0'])],
    ])
    const head = new Map([
      ['next', new Set(['16.5.1'])],
      ['debug', new Set(['3.2.7', '4.4.1'])],
      ['brand-new', new Set(['0.1.0'])],
    ])

    expect(diffResolutions(base, head)).toEqual([
      { name: 'brand-new', version: '0.1.0', previousVersion: null },
      { name: 'debug', version: '4.4.1', previousVersion: '4.4.0' },
      { name: 'next', version: '16.5.1', previousVersion: '16.5.0' },
    ])
  })

  it('同じパッケージの別バージョンが増えただけの場合は、既存の最新バージョンと比較する', () => {
    const base = new Map([['magic-string', new Set(['1.4.3', '1.4.5'])]])
    const head = new Map([['magic-string', new Set(['1.4.3', '1.4.5', '1.5.0'])]])

    expect(diffResolutions(base, head)).toEqual([
      { name: 'magic-string', version: '1.5.0', previousVersion: '1.4.5' },
    ])
  })
})

describe('evaluatePackage', () => {
  const update: PackageChange = { name: 'pkg', version: '1.0.1', previousVersion: '1.0.0' }
  const baseMetadata = {
    _npmUser: { name: 'GitHub Actions' },
    maintainers: [{ name: 'alice' }],
    dist: { attestations: { url: 'https://example.com' } },
  }

  it('変化がなければ何も検知しない', () => {
    expect(evaluatePackage(update, baseMetadata, baseMetadata)).toEqual([])
  })

  it('新規パッケージは要確認にする', () => {
    const findings = evaluatePackage({ ...update, previousVersion: null }, baseMetadata, null)

    expect(findings).toEqual([expect.objectContaining({ severity: 'review' })])
    expect(findings[0].message).toContain('新規に追加')
  })

  it('install スクリプトの追加を要確認にする', () => {
    const findings = evaluatePackage(
      update,
      { ...baseMetadata, scripts: { postinstall: 'node setup.js' } },
      baseMetadata,
    )

    expect(findings).toEqual([
      { severity: 'review', message: 'postinstall スクリプトが追加されました: `node setup.js`' },
    ])
  })

  it('install スクリプトの変更を要確認にする', () => {
    const findings = evaluatePackage(
      update,
      { ...baseMetadata, scripts: { install: 'node evil.js' } },
      { ...baseMetadata, scripts: { install: 'node-gyp rebuild' } },
    )

    expect(findings).toEqual([
      { severity: 'review', message: 'install スクリプトが変更されました: `node evil.js`' },
    ])
  })

  it('変更のない既存の install スクリプトは情報として扱う', () => {
    const metadata = { ...baseMetadata, scripts: { install: 'node-gyp rebuild' } }

    expect(evaluatePackage(update, metadata, metadata)).toEqual([
      { severity: 'info', message: '既存の install スクリプトがあります（変更なし）' },
    ])
  })

  it('install 以外のスクリプトは無視する', () => {
    const metadata = { ...baseMetadata, scripts: { build: 'tsc', test: 'vitest' } }

    expect(evaluatePackage(update, metadata, baseMetadata)).toEqual([])
  })

  it('公開者の変更を要確認にする', () => {
    const findings = evaluatePackage(
      update,
      { ...baseMetadata, _npmUser: { name: 'mallory' } },
      baseMetadata,
    )

    expect(findings).toEqual([
      {
        severity: 'review',
        message:
          '公開者が変わりました（GitHub Actions → mallory、前のバージョンのメンテナーにいないアカウント）',
      },
    ])
  })

  it('個人アカウントから trusted publishing への移行は情報として扱う', () => {
    const findings = evaluatePackage(
      update,
      {
        ...baseMetadata,
        _npmUser: { name: 'GitHub Actions', trustedPublisher: { id: 'github' } },
      },
      { ...baseMetadata, _npmUser: { name: 'isaacs' }, dist: {} },
    )

    expect(findings).toEqual([
      {
        severity: 'info',
        message: 'trusted publishing（provenance 付き）に移行しました（isaacs → GitHub Actions）',
      },
    ])
  })

  it('trusted publishing でも provenance がなければ公開者の変更を要確認にする', () => {
    const findings = evaluatePackage(
      update,
      { ...baseMetadata, _npmUser: { name: 'GitHub Actions', trustedPublisher: {} }, dist: {} },
      { ...baseMetadata, _npmUser: { name: 'isaacs' }, dist: {} },
    )

    expect(findings).toEqual([expect.objectContaining({ severity: 'review' })])
    expect(findings[0].message).toContain('公開者が変わりました')
  })

  it('trusted publishing から個人アカウントへの変更は要確認にする', () => {
    const findings = evaluatePackage(
      update,
      { ...baseMetadata, _npmUser: { name: 'mallory' } },
      { ...baseMetadata, _npmUser: { name: 'GitHub Actions', trustedPublisher: {} } },
    )

    expect(findings.map((f) => f.severity)).toContain('review')
    expect(findings.some((f) => f.message.includes('公開者が変わりました'))).toBe(true)
  })

  it('公開者が既存メンテナーに交代した場合も、その旨を併記して要確認にする', () => {
    const findings = evaluatePackage(
      update,
      { ...baseMetadata, _npmUser: { name: 'alice' } },
      baseMetadata,
    )

    expect(findings).toEqual([
      {
        severity: 'review',
        message: '公開者が変わりました（GitHub Actions → alice、前のバージョンからのメンテナー）',
      },
    ])
  })

  it('メンテナーの追加を要確認にする', () => {
    const findings = evaluatePackage(
      update,
      { ...baseMetadata, maintainers: [{ name: 'alice' }, { name: 'mallory' }] },
      baseMetadata,
    )

    expect(findings).toEqual([
      { severity: 'review', message: 'メンテナーが追加されました: mallory' },
    ])
  })

  it('メンテナーの削除だけなら検知しない', () => {
    const findings = evaluatePackage(
      update,
      { ...baseMetadata, maintainers: [] },
      { ...baseMetadata, maintainers: [{ name: 'alice' }, { name: 'bob' }] },
    )

    expect(findings).toEqual([])
  })

  it('provenance の消失を要確認にする', () => {
    const findings = evaluatePackage(update, { ...baseMetadata, dist: {} }, baseMetadata)

    expect(findings).toEqual([
      {
        severity: 'review',
        message: '前のバージョンにあった provenance（署名付きビルド証明）がありません',
      },
    ])
  })
})

describe('parseAddedActionRefs', () => {
  it('追加された uses: 行だけを抽出する', () => {
    const diff = [
      'diff --git a/.github/workflows/ci.yml b/.github/workflows/ci.yml',
      '--- a/.github/workflows/ci.yml',
      '+++ b/.github/workflows/ci.yml',
      `-        uses: step-security/harden-runner@${SHA_B} # v2.23.0`,
      `+        uses: step-security/harden-runner@${SHA_A} # v2.24.0`,
      `+      - uses: github/codeql-action/init@${SHA_A} # v4.39.6`,
      '+      - uses: actions/setup-node@v4',
      '+      - uses: ./.github/actions/local',
      '+      - uses: docker://alpine:3',
      `       uses: actions/checkout@${SHA_B} # v7.0.1`,
    ].join('\n')

    expect(parseAddedActionRefs(diff)).toEqual([
      {
        file: '.github/workflows/ci.yml',
        action: 'step-security/harden-runner',
        ref: SHA_A,
        tag: 'v2.24.0',
      },
      {
        file: '.github/workflows/ci.yml',
        action: 'github/codeql-action/init',
        ref: SHA_A,
        tag: 'v4.39.6',
      },
      { file: '.github/workflows/ci.yml', action: 'actions/setup-node', ref: 'v4', tag: null },
    ])
  })

  it('同じ参照が複数ファイルにあっても1件にまとめる', () => {
    const line = `+        uses: step-security/harden-runner@${SHA_A} # v2.24.0`
    const diff = ['+++ b/a.yml', line, '+++ b/b.yml', line].join('\n')

    expect(parseAddedActionRefs(diff)).toHaveLength(1)
  })
})

describe('actionRepository', () => {
  it('サブディレクトリ付きのアクションからリポジトリ名を取り出す', () => {
    expect(actionRepository('github/codeql-action/init')).toBe('github/codeql-action')
    expect(actionRepository('actions/checkout')).toBe('actions/checkout')
  })
})

describe('evaluateActionRef', () => {
  const ref: ActionRef = { file: 'ci.yml', action: 'actions/checkout', ref: SHA_A, tag: 'v7.0.1' }

  it('SHA がタグと一致すれば問題なしとする', () => {
    expect(evaluateActionRef(ref, [SHA_B, SHA_A])).toEqual([])
  })

  it('SHA がタグと一致しなければ要確認にする', () => {
    expect(evaluateActionRef(ref, [SHA_B])[0].message).toContain('一致しません')
  })

  it('フルコミットSHAで固定されていなければ要確認にする', () => {
    expect(evaluateActionRef({ ...ref, ref: 'v7' }, null)[0].message).toContain(
      'フルコミットSHAで固定されていません',
    )
  })

  it('タグのコメントがなければ要確認にする', () => {
    expect(evaluateActionRef({ ...ref, tag: null }, null)[0].message).toContain('タグのコメント')
  })

  it('タグが見つからない・取得に失敗した場合は要確認にする', () => {
    expect(evaluateActionRef(ref, [])[0].message).toContain('見つかりません')
    expect(evaluateActionRef(ref, null)[0].message).toContain('取得に失敗')
  })
})

describe('buildReport', () => {
  const change: PackageChange = { name: 'next', version: '16.5.1', previousVersion: '16.5.0' }
  const actionRef: ActionRef = {
    file: 'ci.yml',
    action: 'actions/checkout',
    ref: SHA_A,
    tag: 'v7.0.1',
  }

  it('要確認の項目がなければ問題なしと判定する', () => {
    const { markdown, needsReview } = buildReport(
      [{ change, findings: [] }],
      [{ actionRef, findings: [] }],
    )

    expect(needsReview).toBe(false)
    expect(markdown).toContain(REPORT_MARKER)
    expect(markdown).toContain('リスク要因は見つかりませんでした')
    expect(markdown).not.toContain('### 要確認')
  })

  it('要確認の項目があれば表にまとめる', () => {
    const { markdown, needsReview } = buildReport(
      [{ change, findings: [{ severity: 'review', message: '公開者が変わりました（a → b）' }] }],
      [{ actionRef, findings: [{ severity: 'review', message: 'SHA が一致しません' }] }],
    )

    expect(needsReview).toBe(true)
    expect(markdown).toContain('人間による確認が必要です')
    expect(markdown).toContain('| `next` | 16.5.0 → 16.5.1 | 公開者が変わりました（a → b） |')
    expect(markdown).toContain('SHA が一致しません')
  })

  it('バージョン変更と検知内容が同じパッケージは1行にまとめる', () => {
    const findings = [{ severity: 'review' as const, message: 'メンテナーが追加されました: x' }]
    const { markdown } = buildReport(
      [
        { change: { name: 'pkg', version: '2.0.1', previousVersion: '2.0.0' }, findings },
        { change: { name: 'pkg-linux', version: '2.0.1', previousVersion: '2.0.0' }, findings },
        { change: { name: 'other', version: '1.0.1', previousVersion: '1.0.0' }, findings },
      ],
      [],
    )

    expect(markdown).toContain(
      '| `pkg`<br>`pkg-linux` | 2.0.0 → 2.0.1 | メンテナーが追加されました: x |',
    )
    expect(markdown).toContain('| `other` | 1.0.0 → 1.0.1 | メンテナーが追加されました: x |')
  })

  it('情報レベルの項目だけなら要確認にしない', () => {
    const { needsReview } = buildReport(
      [{ change, findings: [{ severity: 'info', message: '既存の install スクリプト' }] }],
      [],
    )

    expect(needsReview).toBe(false)
  })

  it('表を壊さないようにパイプ記号をエスケープする', () => {
    const { markdown } = buildReport(
      [{ change, findings: [{ severity: 'review', message: 'a | b' }] }],
      [],
    )

    expect(markdown).toContain('a \\| b')
  })
})
