import { useEffect, useRef, useState } from 'react'
import { Droplets, ChevronDown } from 'lucide-react'
import type { Plant, CareEvent, WateringConfig } from '../../domain/models'
import { localDateKey } from '../../domain/calendar'
import {
  shiftDate,
  wateringHistory,
  wateringPlan,
  snoozeReasons,
} from '../../domain/watering'
import { useRepositories } from '../../app/repository-context'
import { applyWateringAction, wateringKey } from '../../app/watering-service'
import type { WateringAction } from '../../app/watering-service'
import { RepositoryError } from '../../domain/errors'
import { useUnsavedChanges } from '../../hooks/useUnsavedChanges'
import './watering.css'

function useLocalTime() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const refresh = () => {
      const current = new Date()
      setNow(current)
      window.clearTimeout(tick)
      tick = window.setTimeout(refresh, 60000 - (current.getTime() % 60000))
    }
    let tick = window.setTimeout(refresh, 60000 - (Date.now() % 60000))
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearTimeout(tick)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [])
  return [now, setNow] as const
}

type Panel = 'settings' | 'complete' | 'snooze' | 'skip'

export function WateringCard({
  plant,
  events,
}: {
  plant: Plant
  events: CareEvent[]
}) {
  const { repositories, invalidate } = useRepositories()
  const [now, setNow] = useLocalTime()
  const today = localDateKey(now)
  const config = plant.wateringSchedule
  const history = wateringHistory(events, now)
  const plan = wateringPlan(history, config, now)
  const key = wateringKey(plant, history, now)
  const [panel, setPanel] = useState<Panel>()
  const [mode, setMode] = useState<WateringConfig['mode'] | 'off'>('off')
  const [days, setDays] = useState('')
  const [time, setTime] = useState('')
  const [reason, setReason] = useState('')
  const [custom, setCustom] = useState('')
  const [date, setDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const lock = useRef(false)
  const { guard } = useUnsavedChanges(
    panel === 'settings' || panel === 'snooze',
    busy,
  )
  const suggested = history.recommendation
  const dateLabel =
    plan.status === 'overdue'
      ? '확인일이 지났어요'
      : plan.status === 'today'
        ? plan.due
          ? '오늘 확인해 주세요'
          : '오늘 확인 예정'
        : '다음 확인'
  function open(next?: Panel) {
    setPanel(next)
    setMode(config?.mode ?? (suggested ? 'recommended' : 'manual'))
    setDays(config?.mode === 'manual' ? String(config.days) : '')
    setTime(config?.time ?? '09:00')
    setReason('')
    setCustom('')
    setDate('')
    setError('')
    setNotice('')
  }
  async function submit(action: WateringAction) {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await applyWateringAction(repositories, plant.id, key, action)
      setPanel(undefined)
      setNotice(
        action.type === 'complete'
          ? '오늘 물주기를 기록했어요.'
          : action.type === 'skip'
            ? '이번 확인을 건너뛰었어요.'
            : action.type === 'snooze'
              ? '확인 날짜를 미뤘어요.'
              : action.schedule
                ? '확인 일정을 저장했어요.'
                : '물주기 알림을 껐어요.',
      )
    } catch (cause) {
      setError(
        cause instanceof RepositoryError && cause.code !== 'STORAGE'
          ? cause.message
          : '저장하지 못했어요. 다시 시도해 주세요.',
      )
    } finally {
      lock.current = false
      setBusy(false)
      // A completed record can be newer than the last minute tick.
      setNow(new Date())
      invalidate()
    }
  }
  const manualDays = /^\d+$/.test(days) ? Number(days) : 0
  const draftDays = mode === 'manual' ? manualDays : suggested
  const preview =
    mode !== 'off' &&
    history.lastDate &&
    draftDays &&
    draftDays >= 1 &&
    draftDays <= 365 &&
    time
      ? shiftDate(history.lastDate, draftDays)
      : undefined
  const isToday = history.lastDate === today
  return (
    <section
      className="watering surface"
      aria-label="물주기 일정"
      aria-busy={busy}
    >
      {guard}
      <div className="watering-heading">
        <h2>
          <Droplets aria-hidden="true" size={18} />
          물주기 일정
        </h2>
        <button
          type="button"
          className="watering-edit"
          disabled={busy}
          aria-expanded={panel === 'settings'}
          onClick={() => open(panel === 'settings' ? undefined : 'settings')}
        >
          {config ? '일정 수정' : '알림 설정'}
          <ChevronDown aria-hidden="true" size={16} />
        </button>
      </div>
      <p className="watering-history">
        {history.lastDate ? (
          <>
            마지막 물주기{' '}
            <time dateTime={history.lastDate}>{history.lastDate}</time> ·{' '}
            {plan.elapsed === 0 ? '오늘' : plan.elapsed + '일 전'}
          </>
        ) : (
          '아직 물주기 기록이 없어요.'
        )}
      </p>
      {config && (
        <div className="watering-due">
          <p>
            {config.mode === 'manual' ? '직접 설정' : '추천 주기'}
            {plan.days ? ' · ' + plan.days + '일마다' : ''} · {config.time}
          </p>
          {plan.date ? (
            <>
              <strong>
                {dateLabel} · <time dateTime={plan.date}>{plan.date}</time>
              </strong>
              <p>흙 상태를 먼저 살펴보고 물을 주세요.</p>
            </>
          ) : (
            <p>
              {history.last
                ? '추천 기록이 부족해요. 주기를 직접 설정해 주세요.'
                : '첫 물주기를 기록하면 확인일을 계산해요.'}
            </p>
          )}
          {plan.override && (
            <p>
              {plan.override.kind === 'snooze'
                ? '미룬 일정'
                : '이번 회차 건너뜀'}
              {plan.override.reason && ' · ' + plan.override.reason}
            </p>
          )}
        </div>
      )}
      {!config && !panel && (
        <p>
          알림 꺼짐 ·{' '}
          {suggested
            ? '기록상 ' + suggested + '일 간격으로 흙을 확인해 보세요.'
            : '기록이 적을 때는 주기를 직접 정할 수 있어요.'}
        </p>
      )}
      {config && !panel && (
        <div className="watering-actions">
          <button
            type="button"
            className="primary-button"
            disabled={busy || isToday}
            onClick={() => open('complete')}
          >
            {isToday ? '오늘 물주기 기록 완료' : '물주기 완료'}
          </button>
          {plan.date && plan.days && plan.date <= today && (
            <>
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => open('snooze')}
              >
                미루기
              </button>
              <button
                type="button"
                className="secondary-button"
                disabled={busy}
                onClick={() => open('skip')}
              >
                이번 알림 건너뛰기
              </button>
            </>
          )}
        </div>
      )}
      {panel && (
        <fieldset className="watering-editor" disabled={busy}>
          {panel === 'settings' && (
            <>
              <legend>물주기 알림 설정</legend>
              {(['recommended', 'manual', 'off'] as const).map((option) => (
                <label key={option}>
                  <input
                    type="radio"
                    name="watering-mode"
                    checked={mode === option}
                    disabled={option === 'recommended' && !suggested}
                    onChange={() => setMode(option)}
                  />
                  {option === 'recommended'
                    ? '추천 주기 사용'
                    : option === 'manual'
                      ? '직접 주기 설정'
                      : '알림 사용 안 함'}
                </label>
              ))}
              <p className="watering-hint">
                {suggested ? (
                  <>
                    추천 {suggested}일 ·{' '}
                    {history.useSeason ? '현재 계절의' : '최근'} 물주기 간격{' '}
                    {history.sample.join('일, ')}일의 중앙값을 반올림했어요.
                  </>
                ) : (
                  '서로 다른 날에 물을 준 기록이 3회 이상 있어야 추천할 수 있어요. 우선 직접 설정해 주세요.'
                )}
              </p>
              {mode === 'manual' && (
                <label>
                  확인 주기(일)
                  <input
                    inputMode="numeric"
                    type="number"
                    min={1}
                    max={365}
                    step={1}
                    placeholder="1~365"
                    value={days}
                    onChange={(e) => setDays(e.target.value)}
                  />
                </label>
              )}
              {mode !== 'off' && (
                <>
                  <label>
                    알림 희망 시각
                    <input
                      type="time"
                      value={time}
                      onChange={(e) => setTime(e.target.value)}
                    />
                  </label>
                  {preview && (
                    <p>
                      마지막 물주기 기준 · {preview} {time}
                    </p>
                  )}
                  <p className="watering-hint">
                    현재는 앱 안에서만 확인할 수 있어요. 기기 현지 시각을
                    기준으로 해요.
                  </p>
                </>
              )}
              {config?.exception && (
                <p>설정을 저장하면 이번 회차의 변경을 해제해요.</p>
              )}
              <button
                type="button"
                className="primary-button"
                disabled={
                  mode !== 'off' &&
                  (!time || !draftDays || draftDays < 1 || draftDays > 365)
                }
                onClick={() =>
                  void submit({
                    type: 'configure',
                    schedule:
                      mode === 'off'
                        ? undefined
                        : mode === 'manual'
                          ? { mode, time, days: manualDays }
                          : { mode, time },
                  })
                }
              >
                설정 저장
              </button>
            </>
          )}
          {panel === 'complete' && (
            <>
              <legend>오늘 물을 주셨나요?</legend>
              <p>실제로 물을 줬을 때만 오늘 관리 기록에 추가해 주세요.</p>
              <button
                type="button"
                className="primary-button"
                onClick={() => void submit({ type: 'complete' })}
              >
                물주기 기록 저장
              </button>
            </>
          )}
          {panel === 'skip' && (
            <>
              <legend>이번 확인을 건너뛸까요?</legend>
              {plan.days && (
                <p>
                  다음 확인은 {shiftDate(today, plan.days)}이에요. 물주기 기록은
                  추가되지 않아요.
                </p>
              )}
              <button
                type="button"
                className="primary-button"
                onClick={() => void submit({ type: 'skip' })}
              >
                건너뛰기 확인
              </button>
            </>
          )}
          {panel === 'snooze' && (
            <>
              <legend>다음 확인일 선택</legend>
              <label>
                미루는 이유 (선택)
                <select
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                >
                  <option value="">선택 안 함</option>
                  {snoozeReasons.map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                  <option value="other">기타 직접 입력</option>
                </select>
              </label>
              {reason === 'other' && (
                <label>
                  기타 사유 (선택)
                  <input
                    type="text"
                    maxLength={200}
                    value={custom}
                    onChange={(e) => setCustom(e.target.value)}
                  />
                </label>
              )}
              <div className="watering-actions">
                {(['tomorrow', 'threeDays'] as const).map((until) => (
                  <button
                    key={until}
                    type="button"
                    className="secondary-button"
                    onClick={() =>
                      void submit({
                        type: 'snooze',
                        until,
                        reason: reason === 'other' ? custom : reason,
                      })
                    }
                  >
                    {until === 'tomorrow'
                      ? '내일 다시 알려줘'
                      : '3일 뒤 다시 알려줘'}
                  </button>
                ))}
              </div>
              <label>
                원하는 날짜
                <input
                  type="date"
                  min={shiftDate(today, 1)}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="primary-button"
                disabled={!date || date <= today}
                onClick={() =>
                  void submit({
                    type: 'snooze',
                    until: { date },
                    reason: reason === 'other' ? custom : reason,
                  })
                }
              >
                선택한 날짜로 미루기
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
      {notice && <p role="status">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
