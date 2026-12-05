import { useCallback, useEffect, useRef, useState } from 'react'
import { useRepositories } from '../app/repository-context'
import {
  exportRecoveryArchive,
  orphanedPresets,
  relationIssueCount,
} from '../app/recovery-export'
import { useRepositoryQuery } from '../hooks/useRepositoryQuery'

type Archive = Awaited<ReturnType<typeof exportRecoveryArchive>>

/** This is a read-only evidence export, not a restore or automatic repair. */
export function RecoveryCard({
  busy,
  onBusy,
}: {
  busy: boolean
  onBusy: (value: string) => void
}) {
  const { repositories } = useRepositories()
  const query = useCallback(
    () => repositories.backup.snapshot(),
    [repositories],
  )
  const { result } = useRepositoryQuery(query)
  const [acknowledged, setAcknowledged] = useState(false)
  const [archive, setArchive] = useState<Archive>()
  const [error, setError] = useState('')
  const link = useRef<HTMLAnchorElement>(null)
  const lock = useRef(false)
  useEffect(() => {
    if (!archive) return
    const url = URL.createObjectURL(archive.blob)
    if (link.current) link.current.href = url
    return () => URL.revokeObjectURL(url)
  }, [archive])
  if (result.status !== 'success') return null
  const orphans = orphanedPresets(result.data)
  const issues = relationIssueCount(result.data)
  if (!issues) return null
  async function makeArchive() {
    if (busy || lock.current || !acknowledged) return
    lock.current = true
    onBusy('복구 자료를 만들고 있어요…')
    setError('')
    try {
      setArchive(await exportRecoveryArchive(repositories))
    } catch {
      setError('복구 자료를 만들지 못했어요. 원본 데이터는 변경되지 않았어요.')
    } finally {
      lock.current = false
      onBusy('')
    }
  }
  return (
    <section className="backup-card surface" aria-labelledby="recovery-title">
      <h2 id="recovery-title">연결 확인이 필요한 데이터</h2>
      <p role="alert">
        연결 확인이 필요한 항목이 {issues}개 있어요. 식물이 없는 즐겨찾기는
        {orphans.length}개예요. 자동으로 삭제하거나 다른 식물에 연결하지 않아요.
      </p>
      <p>
        일반 백업에 오류가 생길 수 있어요. 복구 자료에는
        식물·기록·사진·즐겨찾기와 타이머 상태가 포함됩니다. 암호화되지 않으니
        안전한 곳에 보관해 주세요.
      </p>
      <p>
        이 파일은 진단용 원본 자료이며 일반 백업 복원 화면에서 열 수 없어요.
        연결을 수정하기 전 원본 자료를 보관해 주세요.
      </p>
      <label>
        <input
          type="checkbox"
          checked={acknowledged}
          disabled={busy}
          onChange={(event) => setAcknowledged(event.target.checked)}
        />{' '}
        복구 자료가 암호화되지 않으며 일반 백업과 다름을 확인했어요.
      </label>
      <button
        type="button"
        className="secondary-button"
        disabled={busy || !acknowledged}
        onClick={() => void makeArchive()}
      >
        복구 자료 만들기
      </button>
      {archive && (
        <p>
          <a ref={link} download={archive.filename}>
            복구 자료 다운로드
          </a>
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
