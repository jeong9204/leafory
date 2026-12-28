import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronDown, Sun } from 'lucide-react'
import type { Plant, LightConfig } from '../../domain/models'
import { localDateKey } from '../../domain/calendar'
import {
  dayNames,
  repeats,
  modes,
  durationLabel,
  plannedMinutes,
  endFromPreset,
  lightAgenda,
  slotLabel,
} from '../../domain/light-schedule'
import type { LightSlot } from '../../domain/light-schedule'
import { useRepositories } from '../../app/repository-context'
import {
  changeLightSchedule,
  scheduleState,
} from '../../app/light-schedule-service'
import type { ScheduleAction } from '../../app/light-schedule-service'
import { localDateTime } from '../../app/care-service'
import { RepositoryError } from '../../domain/errors'
import { useRepositoryQuery } from '../../hooks/useRepositoryQuery'
import { useUnsavedChanges } from '../../hooks/useUnsavedChanges'
import './light-schedule.css'

const defaults: LightConfig = {
  name: '나의 식물등',
  enabled: true,
  start: '09:00',
  end: '17:00',
  weekdays: repeats.daily,
  mode: 'confirm',
}
function ScheduleEditor({
  initial,
  plantId,
  onSave,
}: {
  initial: LightConfig
  plantId: string
  onSave: (value: LightConfig) => void
}) {
  const { repositories } = useRepositories()
  const options = useRepositoryQuery(
    useCallback(
      () => repositories.lightPresets.listByPlant(plantId),
      [repositories, plantId],
    ),
  )
  const presets = options.result.status === 'success' ? options.result.data : []
  const [draft, setDraft] = useState(initial)
  const time = plannedMinutes(draft.start, draft.end)
  function patch(changes: Partial<LightConfig>) {
    setDraft((old) => ({ ...old, ...changes }))
  }
  const group =
    Object.entries(repeats).find(
      ([, days]) =>
        days.length === draft.weekdays.length &&
        days.every((d) => draft.weekdays.includes(d)),
    )?.[0] ?? 'custom'
  return (
    <>
      <legend>반복 일정 설정</legend>
      <label>
        <input
          type="checkbox"
          checked={draft.enabled}
          onChange={(e) => patch({ enabled: e.target.checked })}
        />
        반복 일정 사용
      </label>
      {options.result.status === 'error' && (
        <p role="alert">
          즐겨찾기를 불러올 수 없어요. 시각을 직접 입력해 주세요.
        </p>
      )}
      {presets.length > 0 && (
        <label>
          즐겨찾기 불러오기
          <select
            value=""
            onChange={(e) => {
              const item = presets.find((p) => p.id === e.target.value)
              if (item)
                patch({
                  name: item.name,
                  end: endFromPreset(draft.start, item.durationMinutes),
                })
            }}
          >
            <option value="">현재 시작 시각에 사용 시간 적용</option>
            {presets.map((p) => (
              <option
                key={p.id}
                value={p.id}
                disabled={p.durationMinutes >= 1440 || !draft.start}
              >
                {p.name} · {durationLabel(p.durationMinutes)}
                {p.durationMinutes >= 1440 ? ' (24시간 이상)' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        일정 이름
        <input
          type="text"
          maxLength={80}
          value={draft.name}
          onChange={(e) => patch({ name: e.target.value })}
        />
      </label>
      <div className="light-times">
        <label>
          시작 시각
          <input
            type="time"
            value={draft.start}
            onChange={(e) => patch({ start: e.target.value })}
          />
        </label>
        <label>
          종료 시각
          <input
            type="time"
            value={draft.end}
            onChange={(e) => patch({ end: e.target.value })}
          />
        </label>
      </div>
      <p className="light-duration">
        {time
          ? (draft.end < draft.start ? '다음 날 종료 · ' : '당일 종료 · ') +
            durationLabel(time)
          : '시작과 종료 시각을 다르게 입력해 주세요.'}
      </p>
      <label>
        반복
        <select
          value={group}
          onChange={(e) =>
            patch({
              weekdays: repeats[e.target.value as keyof typeof repeats] ?? [],
            })
          }
        >
          <option value="daily">매일</option>
          <option value="weekdays">평일</option>
          <option value="weekend">주말</option>
          <option value="custom">요일 직접 선택</option>
        </select>
      </label>
      <div className="light-week" role="group" aria-label="반복 요일">
        {dayNames.map((day, i) => (
          <button
            key={day}
            type="button"
            aria-pressed={draft.weekdays.includes(i)}
            onClick={() =>
              patch({
                weekdays: draft.weekdays.includes(i)
                  ? draft.weekdays.filter((x) => x !== i)
                  : [...draft.weekdays, i].sort(),
              })
            }
          >
            {day}
          </button>
        ))}
      </div>
      <label>
        메모 (선택)
        <textarea
          rows={2}
          maxLength={3000}
          value={draft.memo ?? ''}
          onChange={(e) => patch({ memo: e.target.value })}
        />
      </label>
      <label>
        기록 방식
        <select
          value={draft.mode}
          onChange={(e) =>
            patch({ mode: e.target.value as LightConfig['mode'] })
          }
        >
          {Object.entries(modes).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p className="light-note">
        {draft.mode === 'manual'
          ? '예정 시간만 표시해요. 타이머나 빠른 기록으로 직접 저장해 주세요.'
          : draft.mode === 'confirm'
            ? '종료 후 실제 사용 시간을 확인하고 기록할 수 있어요.'
            : '실제 점등을 감지하거나 기기를 제어하지 않아요. 앱이 열려 있거나 다시 열릴 때 예정 시간으로 기록해요. 여러 건이 밀리면 한 건씩 확인해 주세요.'}
      </p>
      <p>
        저장 후 시작하는 회차부터 적용해요. 수정하면 미확인 회차는 취소되고
        저장한 기록은 유지돼요.
      </p>
      <button
        type="button"
        className="primary-button"
        disabled={!draft.name.trim() || !time || !draft.weekdays.length}
        onClick={() =>
          onSave({
            ...draft,
            name: draft.name.trim(),
            memo: draft.memo?.trim() || undefined,
          })
        }
      >
        일정 저장
      </button>
    </>
  )
}

export function LightCompletion({
  slot,
  onSubmit,
}: {
  slot: LightSlot
  onSubmit: (action: ScheduleAction) => void
}) {
  const [start, setStart] = useState(localDateTime(slot.start))
  const [end, setEnd] = useState(localDateTime(slot.end))
  const [minutes, setMinutes] = useState(String(slot.minutes))
  function change(a: string, b: string) {
    setStart(a)
    setEnd(b)
    const diff = (Date.parse(b) - Date.parse(a)) / 60000
    setMinutes(diff > 0 ? String(diff) : '')
  }
  return (
    <>
      <legend>실제 사용 시간을 확인해 주세요</legend>
      <label>
        실제 시작
        <input
          type="datetime-local"
          value={start}
          onChange={(e) => change(e.target.value, end)}
        />
      </label>
      <label>
        실제 종료
        <input
          type="datetime-local"
          value={end}
          onChange={(e) => change(start, e.target.value)}
        />
      </label>
      <label>
        사용 시간(분)
        <input
          type="number"
          inputMode="numeric"
          min="1"
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
        />
      </label>
      <p>
        {Number(minutes) > 0 &&
          Number(minutes) < 1440 &&
          Number.isInteger(Number(minutes)) && (
            <>
              <strong>실제 사용 {durationLabel(Number(minutes))}</strong>
              <br />
            </>
          )}
        시작일은 {slot.date}로 유지해 주세요. 사용하지 않은 시간은 분 단위로 뺄
        수 있어요.
      </p>
      <button
        type="button"
        className="primary-button"
        disabled={
          !start ||
          !end ||
          !minutes ||
          localDateTime(new Date(start)) !== start ||
          localDateTime(new Date(end)) !== end
        }
        onClick={() =>
          onSubmit({
            type: 'confirm',
            date: slot.date,
            start: new Date(start),
            end: new Date(end),
            minutes: Number(minutes),
          })
        }
      >
        완료 기록 저장
      </button>
    </>
  )
}

type Panel = 'edit' | 'pause' | 'delete' | 'confirm'
export function LightScheduleCard({ plant }: { plant: Plant }) {
  const { repositories, invalidate } = useRepositories()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const refresh = () => setNow(new Date())
    const tick = window.setInterval(refresh, 30000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(tick)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  const [panel, setPanel] = useState<Panel>()
  const [through, setThrough] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const { guard } = useUnsavedChanges(
    panel === 'edit' || panel === 'confirm',
    busy,
  )
  const s = plant.lightSchedule
  const agenda = s && lightAgenda(plant.id, s, now)
  const pending = agenda?.pending
  const paused = !s?.enabled || agenda?.paused
  const today = localDateKey(now)
  const openedAt = useRef<string | undefined>(undefined)
  const expected = scheduleState(plant)
  function open(value?: Panel) {
    openedAt.current = value ? expected : undefined
    setPanel(value)
    setThrough('')
    setMessage('')
    setError('')
  }
  async function act(action: ScheduleAction) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await changeLightSchedule(
        repositories,
        plant.id,
        openedAt.current ?? expected,
        action,
      )
      open()
      setMessage(
        {
          save: '일정을 저장했어요.',
          delete: '일정을 삭제했어요.',
          confirm: '사용 기록을 저장했어요.',
          skipToday: '오늘 일정을 건너뛰었어요.',
          dismiss: '이번 회차를 건너뛰었어요.',
          pause: '일정을 중지했어요.',
          pauseUntil: '중지 기간을 저장했어요.',
          resume: '일정을 재개했어요.',
        }[action.type],
      )
    } catch (e) {
      setError(
        e instanceof RepositoryError && e.code !== 'STORAGE'
          ? e.message
          : '저장하지 못했어요. 다시 시도해 주세요.',
      )
    } finally {
      lock.current = false
      setBusy(false)
      invalidate()
    }
  }
  return (
    <section
      className="light-repeat surface"
      aria-label="식물등 반복 일정"
      aria-busy={busy}
    >
      {guard}
      <div className="light-head">
        <h2>
          <Sun size={18} aria-hidden="true" />
          식물등 반복 일정
        </h2>
        <button
          type="button"
          aria-expanded={panel === 'edit'}
          disabled={busy}
          onClick={() => open(panel === 'edit' ? undefined : 'edit')}
        >
          {s ? '일정 편집' : '일정 추가'}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </div>
      {!s && !panel && (
        <p>매일 비슷한 시간에 켠다면 반복 일정을 설정해 보세요.</p>
      )}
      {s && agenda && (
        <>
          <div className="light-summary">
            <strong>{s.name}</strong>
            <p>
              {s.weekdays.length === 7
                ? '매일'
                : dayNames
                    .filter((_, i) => s.weekdays.includes(i))
                    .join('·')}{' '}
              · {s.start} ~ {s.end < s.start ? '다음 날 ' : ''}
              {s.end}
            </p>
            <p>
              {durationLabel(plannedMinutes(s.start, s.end))} · {modes[s.mode]}
            </p>
            {s.memo && <p>{s.memo}</p>}
            {!s.enabled ? (
              <p>일시 중지 중</p>
            ) : agenda.paused ? (
              <p>{s.pausedThrough}까지 일시 중지</p>
            ) : agenda.skipped ? (
              <p>오늘 일정 건너뜀</p>
            ) : agenda.current ? (
              <p>예정 시간 안이에요.</p>
            ) : null}
            {agenda.current && (
              <p>
                이번 종료 ·{' '}
                {localDateTime(agenda.current.end).replace('T', ' ')}
              </p>
            )}
            {agenda.next && (
              <p>
                다음 시작 · {localDateTime(agenda.next.start).replace('T', ' ')}
              </p>
            )}
            {s.mode === 'auto' && (
              <p>실제 작동과 무관하게 앱을 열 때 예정 시간으로 기록해요.</p>
            )}
          </div>
          {pending && !panel && (
            <div className="light-review">
              <strong>
                {agenda.review
                  ? '여러 회차를 하나씩 확인해 주세요.'
                  : '사용 여부를 확인해 주세요.'}
              </strong>
              <p>{slotLabel(pending)}</p>
              {s.mode === 'auto' && !agenda.review && (
                <p>
                  타이머 또는 겹치는 기록을 확인해 주세요. 저장에 실패했다면
                  다시 시도할 수 있어요.
                </p>
              )}
              <div className="light-controls">
                <button
                  type="button"
                  className="primary-button"
                  disabled={busy}
                  onClick={() => open('confirm')}
                >
                  완료 확인
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() =>
                    void act({ type: 'dismiss', date: pending.date })
                  }
                >
                  이번 회차 건너뛰기
                </button>
              </div>
            </div>
          )}
          {!panel && (
            <div className="light-controls">
              {agenda.todaySlot && agenda.todaySlot.end > now && (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => void act({ type: 'skipToday' })}
                >
                  오늘만 건너뛰기
                </button>
              )}
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() =>
                  paused ? void act({ type: 'resume' }) : open('pause')
                }
              >
                {paused ? '일정 재개' : '일시 중지'}
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => open('delete')}
              >
                일정 삭제
              </button>
            </div>
          )}
        </>
      )}
      {panel && (
        <fieldset className="light-fields" disabled={busy}>
          {panel === 'edit' && (
            <ScheduleEditor
              initial={
                s
                  ? {
                      name: s.name,
                      start: s.start,
                      end: s.end,
                      weekdays: s.weekdays,
                      mode: s.mode,
                      enabled: s.enabled,
                      memo: s.memo,
                    }
                  : defaults
              }
              plantId={plant.id}
              onSave={(config) => void act({ type: 'save', config })}
            />
          )}
          {panel === 'confirm' && pending && (
            <LightCompletion
              key={pending.date}
              slot={pending}
              onSubmit={(a) => void act(a)}
            />
          )}
          {panel === 'delete' && (
            <>
              <legend>반복 일정을 삭제할까요?</legend>
              <p>
                이미 저장한 사용 기록은 그대로 남아요. 미확인 일정은 사라져요.
              </p>
              <button
                type="button"
                className="primary-button"
                onClick={() => void act({ type: 'delete' })}
              >
                반복 일정 삭제
              </button>
            </>
          )}
          {panel === 'pause' && (
            <>
              <legend>언제까지 중지할까요?</legend>
              <p>
                미확인 회차는 취소돼요. 재개한 뒤 새로 시작하는 일정부터
                기록해요.
              </p>
              <label>
                마지막 중지일
                <input
                  type="date"
                  min={today}
                  value={through}
                  onChange={(e) => setThrough(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="primary-button"
                disabled={!through}
                onClick={() => void act({ type: 'pauseUntil', through })}
              >
                선택한 날까지 중지
              </button>
              <button
                type="button"
                className="secondary-button"
                onClick={() => void act({ type: 'pause' })}
              >
                직접 재개할 때까지 중지
              </button>
            </>
          )}
          <button
            type="button"
            className="secondary-button"
            onClick={() => open()}
          >
            취소
          </button>
        </fieldset>
      )}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
