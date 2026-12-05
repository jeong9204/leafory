import { useCallback, useEffect, useRef, useState } from 'react'
import { useRepositories } from '../app/repository-context'
import {
  exportRecoveryArchive,
  orphanedPresets,
  relationIssueCount,
} from '../app/recovery-export'
import { useRepositoryQuery } from '../hooks/useRepositoryQuery'

type Archive = Awaited<ReturnType<typeof exportRecoveryArchive>>

export function RecoveryCard({
  busy,
  beginOperation,
  endOperation,
}: {
  busy: boolean
  beginOperation: (message: string) => boolean
  endOperation: () => void
}) {
  const { repositories, invalidate } = useRepositories()
  const query = useCallback(
    () => repositories.backup.snapshot(),
    [repositories],
  )
  const { result } = useRepositoryQuery(query)
  const [acknowledged, setAcknowledged] = useState(false)
  const [archive, setArchive] = useState<Archive>()
  const [error, setError] = useState('')
  const [presetId, setPresetId] = useState('')
  const [plantId, setPlantId] = useState('')
  const [savedArchive, setSavedArchive] = useState(false)
  const [confirmed, setConfirmed] = useState(false)
  const [success, setSuccess] = useState('')
  const link = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    if (!archive) return
    const url = URL.createObjectURL(archive.blob)
    if (link.current) link.current.href = url
    return () => URL.revokeObjectURL(url)
  }, [archive])
  if (result.status !== 'success') return null
  const orphans = orphanedPresets(result.data)
  const issues = relationIssueCount(result.data)
  if (!issues && !success) return null
  const candidates = archive?.presets.filter((preset) =>
    orphans.some((orphan) => orphan.id === preset.id),
  )
  const preset = candidates?.find((item) => item.id === presetId)
  const plant = result.data.plants.find((item) => item.id === plantId)
  async function makeArchive() {
    if (!acknowledged || !beginOperation('복구 자료를 만들고 있어요…')) return
    setError('')
    setSuccess('')
    setSavedArchive(false)
    setConfirmed(false)
    setPresetId('')
    setPlantId('')
    setArchive(undefined)
    try {
      setArchive(await exportRecoveryArchive(repositories))
    } catch {
      setError('복구 자료를 만들지 못했어요. 원본 데이터는 변경되지 않았어요.')
    } finally {
      endOperation()
    }
  }
  async function relink() {
    if (
      !acknowledged ||
      !savedArchive ||
      !confirmed ||
      !preset ||
      !plant ||
      !beginOperation('즐겨찾기 연결을 저장하고 있어요…')
    )
      return
    setError('')
    setSuccess('')
    try {
      await repositories.lightPresets.relinkOrphan(preset, plant)
      setPresetId('')
      setPlantId('')
      setConfirmed(false)
      setSuccess(
        '선택한 즐겨찾기를 연결했어요. 일반 ZIP 백업을 다시 만들어 보세요.',
      )
    } catch {
      setConfirmed(false)
      setError(
        '연결을 저장하지 못했어요. 데이터를 새로 확인하고 다시 시도해 주세요.',
      )
    } finally {
      invalidate()
      endOperation()
    }
  }
  if (!issues) return <p role="status">{success}</p>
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
      {acknowledged &&
        Boolean(candidates?.length) &&
        result.data.plants.length > 0 && (
          <fieldset disabled={busy}>
            <legend>즐겨찾기 연결 복구</legend>
            <label>
              <input
                type="checkbox"
                checked={savedArchive}
                onChange={(event) => {
                  setSavedArchive(event.target.checked)
                  setConfirmed(false)
                }}
              />{' '}
              복구 자료 파일을 안전한 곳에 저장했어요.
            </label>
            <label>
              연결할 즐겨찾기
              <select
                value={presetId}
                disabled={!savedArchive}
                onChange={(event) => {
                  setPresetId(event.target.value)
                  setConfirmed(false)
                }}
              >
                <option value="">즐겨찾기 선택</option>
                {candidates?.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.durationMinutes}분 ·{' '}
                    {item.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              연결할 식물
              <select
                value={plantId}
                disabled={!savedArchive}
                onChange={(event) => {
                  setPlantId(event.target.value)
                  setConfirmed(false)
                }}
              >
                <option value="">식물 선택</option>
                {result.data.plants.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.id.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            {preset && plant && savedArchive && (
              <label>
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(event) => setConfirmed(event.target.checked)}
                />{' '}
                {preset.name} 즐겨찾기를 {plant.name}에 연결할게요.
              </label>
            )}
            <button
              type="button"
              className="secondary-button"
              disabled={!preset || !plant || !savedArchive || !confirmed}
              onClick={() => void relink()}
            >
              연결 저장
            </button>
          </fieldset>
        )}
      {success && <p role="status">{success}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
