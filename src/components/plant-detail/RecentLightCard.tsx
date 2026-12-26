import { useCallback, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useRepositories } from '../../app/repository-context'
import { localDateTime } from '../../app/care-service'
import { recentLight, saveRecentLight } from '../../app/recent-light-service'
import { localDateKey } from '../../domain/calendar'
import { RepositoryError } from '../../domain/errors'
import { useRepositoryQuery } from '../../hooks/useRepositoryQuery'
import './recent-light.css'

export function RecentLightCard({ plantId }: { plantId: string }) {
  const { repositories, invalidate } = useRepositories()
  const query = useCallback(
    async () => ({
      events: await repositories.careEvents.listByPlant(plantId),
      timer: await repositories.lightTimer.get(),
      presets: await repositories.lightPresets.listByPlant(plantId),
    }),
    [repositories, plantId],
  )
  const { result, reload } = useRepositoryQuery(query)
  const [selectedPreset, setSelectedPreset] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [hours, setHours] = useState('8')
  const [minutesField, setMinutesField] = useState('0')
  const [dateTime, setDateTime] = useState(() => localDateTime())
  const [completed, setCompleted] = useState(false)
  const [duplicateConfirmed, setDuplicateConfirmed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const requestId = useRef(crypto.randomUUID())
  if (result.status === 'loading') return null
  if (result.status === 'error')
    return (
      <section className="recent-light surface">
        <p role="alert">최근 식물등 기록을 불러오지 못했어요.</p>
        <button type="button" onClick={reload}>
          다시 불러오기
        </button>
      </section>
    )
  const { events, timer, presets } = result.data
  const latest = recentLight(events)
  const preset = presets.find((item) => item.id === selectedPreset)
  const minutes = preset?.durationMinutes ?? latest?.durationMinutes
  const sourceId = preset?.id ?? latest?.id
  const duplicate = events.some(
    (event) =>
      event.eventType === 'grow_light' &&
      event.durationMinutes === minutes &&
      localDateKey(new Date(event.occurredAt)) === dateTime.slice(0, 10),
  )
  async function submit() {
    if (lock.current || !sourceId) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await saveRecentLight(repositories, {
        plantId,
        sourceId,
        sourceKind: preset ? 'preset' : 'recent',
        expectedDuration: minutes,
        dateTime,
        requestId: requestId.current,
        completed,
        duplicateConfirmed,
      })
      setSaved(true)
      invalidate()
    } catch (cause) {
      setError(
        cause instanceof RepositoryError && cause.code !== 'STORAGE'
          ? cause.message
          : '저장하지 못했어요. 다시 시도해 주세요.',
      )
      reload()
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  return (
    <section
      className="recent-light surface"
      aria-label="최근 식물등 기록으로 등록"
      aria-busy={busy}
      data-unsaved={
        editing !== null || (!saved && (completed || duplicateConfirmed))
          ? 'true'
          : undefined
      }
    >
      <h2>식물등 빠른 기록</h2>
      <h3>즐겨찾기</h3>
      {presets.map((item) => (
        <div key={item.id} className="recent-light-preset">
          <button
            type="button"
            disabled={busy}
            aria-pressed={selectedPreset === item.id}
            onClick={() => {
              setSelectedPreset(item.id)
              setSaved(false)
              setCompleted(false)
              setDuplicateConfirmed(false)
              requestId.current = crypto.randomUUID()
            }}
          >
            {item.name} · {Math.floor(item.durationMinutes / 60)}시간{' '}
            {item.durationMinutes % 60}분
          </button>{' '}
          <button
            type="button"
            disabled={busy}
            aria-label={`${item.name} 즐겨찾기 수정`}
            onClick={() => {
              setEditing(item.id)
              setName(item.name)
              setHours(String(Math.floor(item.durationMinutes / 60)))
              setMinutesField(String(item.durationMinutes % 60))
            }}
          >
            수정
          </button>{' '}
          <button
            type="button"
            disabled={busy}
            aria-label={`${item.name} 즐겨찾기 삭제`}
            onClick={() => {
              if (!window.confirm(`즐겨찾기 ${item.name}을 삭제할까요?`)) return
              void (async () => {
                if (lock.current) return
                lock.current = true
                setBusy(true)
                try {
                  await repositories.lightPresets.delete(item.id)
                  if (selectedPreset === item.id) setSelectedPreset('')
                  invalidate()
                } catch {
                  setError('즐겨찾기를 삭제하지 못했어요.')
                } finally {
                  setBusy(false)
                  lock.current = false
                }
              })()
            }}
          >
            삭제
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={busy}
        onClick={() => {
          setEditing('new')
          setName('')
          setHours('8')
          setMinutesField('0')
        }}
      >
        자주 쓰는 설정 추가
      </button>
      {editing && (
        <div className="recent-light-editor">
          <label>
            즐겨찾기 이름
            <input
              value={name}
              maxLength={80}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            시간
            <input
              type="number"
              min="0"
              step="1"
              value={hours}
              disabled={busy}
              onChange={(e) => setHours(e.target.value)}
            />
          </label>
          <label>
            분
            <input
              type="number"
              min="0"
              max="59"
              step="1"
              value={minutesField}
              disabled={busy}
              onChange={(e) => setMinutesField(e.target.value)}
            />
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void (async () => {
                if (lock.current) return
                const total = Number(hours) * 60 + Number(minutesField)
                if (
                  !name.trim() ||
                  !/^\d+$/.test(hours) ||
                  !/^\d+$/.test(minutesField) ||
                  Number(minutesField) > 59 ||
                  !Number.isSafeInteger(total) ||
                  total < 1
                ) {
                  setError('이름과 1분 이상의 사용 시간을 입력해 주세요.')
                  return
                }
                lock.current = true
                setBusy(true)
                setError('')
                try {
                  if (editing === 'new')
                    await repositories.lightPresets.create({
                      plantId,
                      name: name.trim(),
                      durationMinutes: total,
                    })
                  else
                    await repositories.lightPresets.update(editing, {
                      name: name.trim(),
                      durationMinutes: total,
                    })
                  setEditing(null)
                  invalidate()
                } catch {
                  setError('즐겨찾기를 저장하지 못했어요. 다시 시도해 주세요.')
                } finally {
                  setBusy(false)
                  lock.current = false
                }
              })()
            }
          >
            설정 저장
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setEditing(null)}
          >
            취소
          </button>
        </div>
      )}
      {latest && (
        <button
          type="button"
          onClick={() => {
            setSelectedPreset('')
            setSaved(false)
            setCompleted(false)
            setDuplicateConfirmed(false)
            requestId.current = crypto.randomUUID()
          }}
        >
          최근 기록 선택
        </button>
      )}
      {minutes !== undefined && (
        <>
          <p>
            사용 시간 {Math.floor(minutes / 60)}시간 {minutes % 60}분 ·{' '}
            {preset
              ? preset.name
              : latest && localDateKey(new Date(latest.occurredAt))}
          </p>
          <p>사용 시간만 불러와요. 시작·종료 시각은 저장되지 않아요.</p>
          <label htmlFor="recent-light-date">새 기록 날짜·시각</label>
          <input
            id="recent-light-date"
            type="datetime-local"
            value={dateTime}
            max={localDateTime()}
            disabled={busy || saved}
            onChange={(e) => {
              setDateTime(e.target.value)
              setDuplicateConfirmed(false)
            }}
          />
          <p>선택한 시각은 기록 시각이며 사용 시작·종료 시각이 아니에요.</p>
          <label className="recent-light-check">
            <input
              type="checkbox"
              checked={completed}
              disabled={busy || saved}
              onChange={(e) => setCompleted(e.target.checked)}
            />
            선택한 날짜에 식물등 사용을 마쳤어요.
          </label>
          {duplicate && !saved && (
            <label className="recent-light-check">
              <input
                type="checkbox"
                checked={duplicateConfirmed}
                disabled={busy}
                onChange={(e) => setDuplicateConfirmed(e.target.checked)}
              />
              같은 날짜에 같은 사용 시간의 기록이 있어요. 별도 사용 기록으로
              추가할게요.
            </label>
          )}
          {timer && (
            <p role="status">
              실행 중이거나 일시정지된 타이머를 먼저 종료해 주세요.
            </p>
          )}
          {saved ? (
            <p role="status">식물등 기록을 저장했어요.</p>
          ) : (
            <button
              type="button"
              className="primary-button"
              disabled={
                busy ||
                !completed ||
                Boolean(timer) ||
                (duplicate && !duplicateConfirmed)
              }
              onClick={() => void submit()}
            >
              {busy
                ? '저장 중…'
                : preset
                  ? '즐겨찾기로 등록'
                  : '최근 기록으로 등록'}
            </button>
          )}
          <Link
            to={`/plants/${plantId}/care/new`}
            state={{ recentLightMinutes: minutes }}
          >
            시간 수정하기
          </Link>
        </>
      )}
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <a href="#light-timer">지금부터 타이머</a>
    </section>
  )
}
