import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ChevronRight, Droplets, Leaf, Sun, X } from 'lucide-react'
import { useRepositories } from '../../app/repository-context'
import { useRepositoryQuery } from '../../hooks/useRepositoryQuery'
import { loadCareList, answerReminder } from '../../app/care-reminder-service'
import {
  readOptions,
  settingsKey,
  historyKey,
  changeKey,
  takeNewReminders,
} from '../../app/care-preferences'
import { careStates } from '../../domain/care-reminders'
import type { CareItem } from '../../domain/care-reminders'
import { localDateKey } from '../../domain/calendar'
import { snoozeReasons, shiftDate } from '../../domain/watering'
import { durationLabel, slotLabel } from '../../domain/light-schedule'
import { LightCompletion } from '../plant-detail/LightScheduleCard'
import { pixelAsset, fallbackPixelAsset } from '../bookshelf/pixel-assets'
import { plantArt } from '../bookshelf/plant-art'
import { RepositoryError } from '../../domain/errors'
import './care.css'

const titles = { water: '물주기', start: '식물등 시작', finish: '식물등 종료' }
type Answer = Parameters<typeof answerReminder>[2]

const important = (i: CareItem) =>
  ['overdue', 'due', 'pending'].includes(i.status)
function timeOf(i: CareItem) {
  const time = i.scheduledAt
  return (
    (localDateKey(time) === localDateKey() ? '' : localDateKey(time) + ' ') +
    String(time.getHours()).padStart(2, '0') +
    ':' +
    String(time.getMinutes()).padStart(2, '0')
  )
}
function rowTime(item: CareItem) {
  const { slot } = item
  if (!slot) return titles[item.kind] + ' · ' + timeOf(item)
  const date = slot.date === localDateKey() ? '' : slot.date + ' · '
  const overnight = localDateKey(slot.end) !== slot.date ? '다음 날 ' : ''
  return (
    '식물등 · ' +
    date +
    slot.start.toTimeString().slice(0, 5) +
    ' ~ ' +
    overnight +
    slot.end.toTimeString().slice(0, 5)
  )
}

function Portrait({ item }: { item: CareItem }) {
  return (
    <img
      aria-hidden="true"
      alt=""
      width="44"
      height="44"
      src={pixelAsset(plantArt(item.plant))}
      className="pixel-art"
      onError={fallbackPixelAsset}
    />
  )
}
function Row({ item, onOpen }: { item: CareItem; onOpen: () => void }) {
  const { status, record } = item
  const Icon = item.kind === 'water' ? Droplets : Sun
  const info = (
    <>
      <Portrait item={item} />
      <span className="care-copy">
        <strong title={item.plant.name}>{item.plant.name}</strong>
        <span>
          <Icon aria-hidden="true" size={14} />
          {rowTime(item)}
        </span>
        {item.backlog && <small>여러 회차 · 오래된 순으로 확인</small>}
        {record && !record.lightOccurrence && item.kind === 'finish' && (
          <small>직접 기록 · {durationLabel(record.durationMinutes!)}</small>
        )}
        {record?.lightOccurrence && (
          <small>
            {record.lightOccurrence.source === 'auto'
              ? '자동 등록'
              : '완료 확인'}{' '}
            · {durationLabel(record.durationMinutes!)}
          </small>
        )}
        {item.conflict && <small>{item.conflict}</small>}
      </span>
      <span className="care-badge">{careStates[status]}</span>
    </>
  )
  return (
    <li data-priority={important(item)}>
      {status === 'completed' ? (
        <Link
          className="care-row"
          to={'/plants/' + item.plantId + '#care-event-' + record?.id}
        >
          {info}
        </Link>
      ) : (
        <button className="care-row" type="button" onClick={onOpen}>
          {info}
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      )}
    </li>
  )
}

function CareList({
  items,
  select,
}: {
  items: CareItem[]
  select: (i: CareItem) => void
}) {
  return (
    <ul className="care-rows">
      {items.map((i) => (
        <Row key={i.id} item={i} onOpen={() => select(i)} />
      ))}
    </ul>
  )
}

function WaterActions({
  item,
  save,
}: {
  item: CareItem
  save: (action: Answer) => void
}) {
  const [reason, setReason] = useState('')
  const [other, setOther] = useState('')
  const [date, setDate] = useState('')
  const [step, setStep] = useState<'complete' | 'skip'>()
  const today = new Date()
  const why = reason === 'other' ? other : reason
  const period = item.plan?.days
  const config = item.plant.wateringSchedule!
  const preview = (d: string) => d + ' ' + config.time
  if (step)
    return (
      <>
        <p>
          {step === 'complete'
            ? '실제로 물을 주셨나요? 오늘 관리 기록에 한 건을 추가해요.'
            : '관리 기록을 추가하지 않고 이번 확인만 건너뛰어요.'}
        </p>
        {period && (
          <p>다음 확인 · {preview(shiftDate(localDateKey(today), period))}</p>
        )}
        <button
          type="button"
          className="primary-button"
          onClick={() => save({ type: step })}
        >
          {step === 'complete' ? '물주기 기록 저장' : '건너뛰기 확인'}
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={() => setStep(undefined)}
        >
          돌아가기
        </button>
      </>
    )
  return (
    <>
      <p>흙 상태를 살펴보세요. 아직 촉촉하면 물주기를 미뤄도 괜찮아요.</p>
      <button
        type="button"
        className="primary-button"
        onClick={() => setStep('complete')}
      >
        물주기 완료
      </button>
      <label>
        미루는 이유 (선택)
        <select value={reason} onChange={(e) => setReason(e.target.value)}>
          <option value="">선택 안 함</option>
          {snoozeReasons.map((r) => (
            <option key={r}>{r}</option>
          ))}
          <option value="other">기타 직접 입력</option>
        </select>
      </label>
      {reason === 'other' && (
        <label>
          기타 사유 (선택)
          <input
            maxLength={200}
            value={other}
            onChange={(e) => setOther(e.target.value)}
          />
        </label>
      )}
      <div className="care-pair">
        <button
          type="button"
          className="secondary-button"
          onClick={() =>
            save({ type: 'snooze', until: 'tomorrow', reason: why })
          }
        >
          내일 다시 알려줘
        </button>
        <button
          type="button"
          className="secondary-button"
          onClick={() =>
            save({ type: 'snooze', until: 'threeDays', reason: why })
          }
        >
          3일 뒤 다시 알려줘
        </button>
      </div>
      <details className="care-custom">
        <summary>원하는 날짜에 다시 알려줘</summary>
        <label>
          다시 확인할 날짜
          <input
            type="date"
            min={shiftDate(localDateKey(today), 1)}
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </label>
        <button
          type="button"
          className="secondary-button"
          disabled={!date || date <= localDateKey(today)}
          onClick={() => save({ type: 'snooze', until: { date }, reason: why })}
        >
          선택한 날짜로 미루기
        </button>
      </details>
      <p>희망 시각 {config.time}은 유지돼요.</p>
      <button
        className="care-quiet"
        type="button"
        onClick={() => setStep('skip')}
      >
        이번 알림 건너뛰기
      </button>
    </>
  )
}

function CareDetail({
  item,
  save,
  close,
}: {
  item: CareItem
  save: (a: Answer) => void
  close: () => void
}) {
  const { slot, plan, history, plant } = item
  const [edit, setEdit] = useState(false)
  return (
    <>
      <div className="care-facts">
        <strong>
          {titles[item.kind]} · {careStates[item.status]}
        </strong>
        {slot ? (
          <p>
            {slotLabel(slot)} · {durationLabel(slot.minutes)}
          </p>
        ) : (
          <p>
            {item.date} · {timeOf(item).slice(-5)}
          </p>
        )}
        {history && plan && (
          <>
            <p>
              마지막 물주기 · {history.lastDate} ({plan.elapsed}일 전)
            </p>
            <p>
              {plant.wateringSchedule?.mode === 'manual'
                ? '직접 설정'
                : '추천 주기'}{' '}
              · {plan.days}일마다
            </p>
            {plan.override?.reason && <p>미룬 이유 · {plan.override.reason}</p>}
          </>
        )}
        {item.conflict && <p>{item.conflict}</p>}
      </div>
      <fieldset className="care-fields">
        {item.kind === 'water' && !plan?.due && (
          <p>
            확인 시각에 흙 상태를 살펴보세요. 실제 물주기는 식물 상세에서 기록할
            수 있어요.
          </p>
        )}
        {item.kind === 'water' && plan?.due && (
          <WaterActions item={item} save={save} />
        )}
        {item.kind === 'start' && slot && item.status === 'due' && (
          <>
            <p>실제로 켰는지 확인해 주세요. 타이머는 직접 시작할 수 있어요.</p>
            <Link
              className="primary-button"
              to={'/plants/' + item.plantId + '#light-timer'}
              onClick={close}
            >
              식물등 관리하기
            </Link>
            <button
              type="button"
              className="secondary-button"
              onClick={() => save({ type: 'skipToday' })}
            >
              이번 시작 일정 건너뛰기
            </button>
          </>
        )}
        {item.kind === 'finish' && slot && (
          <>
            {item.backlog && (
              <details open>
                <summary>미처리 회차 · 오래된 순으로 확인</summary>
                <ul>
                  {item.backlog.map((s) => (
                    <li key={s.date}>{slotLabel(s)}</li>
                  ))}
                </ul>
                <p>
                  한 번에 최대 10개를 보여 드려요. 첫 회차를 처리하면 다음
                  회차를 선택할 수 있어요.
                </p>
              </details>
            )}
            {edit ? (
              <LightCompletion
                slot={slot}
                onSubmit={(action) => {
                  if (action.type === 'confirm') save(action)
                }}
              />
            ) : (
              !item.conflict && (
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => setEdit(true)}
                >
                  사용 완료 기록하기
                </button>
              )
            )}
            <button type="button" className="secondary-button" onClick={close}>
              나중에 확인하기
            </button>
            <button
              type="button"
              className="care-quiet"
              onClick={() => save({ type: 'dismiss', date: item.date })}
            >
              이번 회차 건너뛰기
            </button>
          </>
        )}
        {item.kind !== 'start' || !slot || item.status !== 'due' ? (
          <Link
            className="care-quiet"
            onClick={close}
            to={'/plants/' + item.plantId}
          >
            식물 상세 보기
          </Link>
        ) : null}
      </fieldset>
    </>
  )
}

type Popup =
  { type: 'summary'; items: CareItem[] } | { type: 'detail'; item: CareItem }

function ReminderDialog({
  stale,
  popup,
  select,
  close,
  submit,
  busy,
  error,
}: {
  stale: boolean
  popup: Popup
  select: (i: CareItem) => void
  close: () => void
  submit: (a: Answer) => void
  busy: boolean
  error: string
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const item = popup.type === 'detail' ? popup.item : undefined
  useEffect(() => {
    const el = dialog.current!
    const previous = document.activeElement
    el.showModal()
    el.querySelector<HTMLButtonElement>('.care-close')?.focus()
    return () => {
      el.close()
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      className="care-modal"
      aria-labelledby="care-title"
      onCancel={(e) => {
        e.preventDefault()
        if (!busy) close()
      }}
    >
      <div className="care-modal-head">
        {item ? <Portrait item={item} /> : <Leaf aria-hidden="true" />}
        <h2 id="care-title">
          {item
            ? item.kind === 'water'
              ? item.plant.name +
                (item.plan?.due ? '의 흙을 확인해 주세요!' : ' · 물주기 예정')
              : item.plant.name + ' · ' + titles[item.kind]
            : '확인할 관리 ' +
              (popup.type === 'summary' ? popup.items.length : 0) +
              '건'}
        </h2>
        <button
          type="button"
          className="care-close"
          aria-label="관리 알림 닫기"
          onClick={close}
          disabled={busy}
        >
          <X size={20} />
        </button>
      </div>
      {popup.type === 'summary' ? (
        <>
          <p>
            {popup.items.length
              ? '지금 살펴볼 식물을 선택해 주세요. 닫아도 홈에서 다시 볼 수 있어요.'
              : '다른 창에서 처리했거나 일정이 변경됐어요. 목록을 다시 확인해 주세요.'}
          </p>
          <CareList items={popup.items} select={select} />
        </>
      ) : (
        <fieldset disabled={busy || stale} className="care-body">
          <CareDetail item={popup.item} save={submit} close={close} />
        </fieldset>
      )}
      {stale && !error && (
        <p role="alert">
          이 회차가 변경됐어요. 닫고 최신 목록에서 확인해 주세요.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </dialog>
  )
}

function obstructed() {
  return (
    document.visibilityState === 'hidden' ||
    Boolean(
      document.querySelector(
        'dialog[open],[aria-busy="true"],[data-unsaved="true"],[data-update-prompt="true"],[aria-modal="true"],.plant-menu-panel,.recent-light-editor,.light-repeat-editor,.watering-editor,.light-fields,.timer-confirm',
      ),
    )
  )
}
const none: CareItem[] = []
export function CareCenter({
  compact = false,
  children,
}: {
  compact?: boolean
  children?: (
    items: CareItem[],
    select: (item: CareItem) => void,
  ) => React.ReactNode
}) {
  const { repositories, invalidate } = useRepositories()
  const calendar = Boolean(children)
  const query = useCallback(
    () => loadCareList(repositories, undefined, calendar),
    [repositories, calendar],
  )
  const { result, reload } = useRepositoryQuery(query)
  const [options, setOptions] = useState(readOptions)
  const session = useRef(new Set<string>())
  const [popup, setPopup] = useState<Popup>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const lock = useRef(false)
  const items = result.status === 'success' ? result.data : none
  useEffect(() => {
    const storage = (e: StorageEvent) => {
      if (e.key === changeKey) reload()
      if (e.key === settingsKey) setOptions(readOptions())
      if (e.key === historyKey && !e.newValue) session.current.clear()
    }
    const restore = () => {
      session.current.clear()
      reload()
    }
    window.addEventListener('storage', storage)
    window.addEventListener(historyKey, restore)
    return () => {
      window.removeEventListener('storage', storage)
      window.removeEventListener(historyKey, restore)
    }
  }, [reload])
  useEffect(() => {
    let tick: number
    const refresh = () => {
      window.clearTimeout(tick)
      reload()
      schedule()
    }
    function schedule() {
      const now = Date.now()
      let delay = 60000 - (now % 60000)
      for (const item of items) {
        for (const at of [item.slot?.start, item.slot?.end, item.plan?.next]) {
          if (at && at.getTime() > now)
            delay = Math.min(delay, at.getTime() - now)
        }
      }
      tick = window.setTimeout(refresh, Math.max(1, delay))
    }
    schedule()
    window.addEventListener('pageshow', refresh)
    return () => {
      window.clearTimeout(tick)
      window.removeEventListener('pageshow', refresh)
    }
  }, [items, reload])
  useEffect(() => {
    if (result.status !== 'success' || popup) return
    let cancelled = false
    let scheduled = false
    const show = () => {
      if (cancelled || obstructed()) return
      for (const id of session.current)
        if (!items.some((i) => i.id === id)) session.current.delete(id)
      const due = takeNewReminders(items, session.current)
      if (due.length)
        setPopup(
          due.length === 1
            ? { type: 'detail', item: due[0] }
            : { type: 'summary', items: due },
        )
    }
    // Watch blockers only while a reminder actually needs a safe opportunity.
    const observer = new MutationObserver(attempt)
    function attempt() {
      if (cancelled || scheduled) return
      if (obstructed()) {
        observer.observe(document.body, {
          attributes: true,
          childList: true,
          subtree: true,
          attributeFilter: [
            'open',
            'aria-busy',
            'aria-modal',
            'data-unsaved',
            'data-update-prompt',
            'aria-expanded',
            'class',
          ],
        })
        return
      }
      observer.disconnect()
      scheduled = true
      const claim = () => {
        scheduled = false
        if (cancelled) return
        if (obstructed()) {
          attempt()
          return
        }
        show()
      }
      if (navigator.locks)
        void navigator.locks.request('leafory-care-popup', claim).catch(() => {
          if (scheduled) claim()
        })
      else claim()
    }
    const timeout = window.setTimeout(attempt, 0)
    return () => {
      cancelled = true
      observer.disconnect()
      window.clearTimeout(timeout)
    }
  }, [items, popup, options, result.status])
  const select = (item: CareItem) => {
    setError('')
    setPopup({ type: 'detail', item })
  }
  function close() {
    if (!lock.current) {
      setPopup(undefined)
      setError('')
    }
  }
  async function submit(action: Answer) {
    if (lock.current || popup?.type !== 'detail') return
    lock.current = true
    setBusy(true)
    setError('')
    setMessage('')
    const item = popup.item
    try {
      await answerReminder(repositories, item, action)
      setPopup(undefined)
      setMessage(
        action.type === 'complete'
          ? '오늘 물주기를 기록했어요.'
          : action.type === 'snooze'
            ? '희망 시각을 유지하고 확인일을 미뤘어요.'
            : action.type === 'confirm'
              ? '식물등 기록을 저장했어요.'
              : '이번 회차를 건너뛰었어요.',
      )
    } catch (e) {
      setError(
        e instanceof RepositoryError && e.code !== 'STORAGE'
          ? e.message
          : '저장하지 못했어요. 입력을 유지했으니 다시 시도해 주세요.',
      )
    } finally {
      lock.current = false
      setBusy(false)
      invalidate()
    }
  }
  const pending = items.filter(
    (i) => !['completed', 'snoozed', 'skipped', 'paused'].includes(i.status),
  )
  const needsCheck = pending.filter(important).length
  const completed = items.filter((i) => i.status === 'completed')
  const other = items.filter((i) =>
    ['snoozed', 'skipped', 'paused'].includes(i.status),
  )
  const current = popup?.type === 'detail' ? popup.item : undefined
  const outdated =
    current &&
    result.status === 'success' &&
    !items.some(
      (i) =>
        i.id === current.id &&
        i.status === current.status &&
        i.observedDay === current.observedDay,
    )
  const safePopup =
    popup?.type === 'summary' && result.status === 'success'
      ? {
          ...popup,
          items: popup.items.filter((old) =>
            items.some((i) => i.id === old.id && i.notify),
          ),
        }
      : popup
  const alerts = safePopup && (
    <ReminderDialog
      key={safePopup.type === 'detail' ? safePopup.item.id : 'summary'}
      popup={safePopup}
      select={select}
      close={close}
      submit={(a) => void submit(a)}
      busy={busy}
      stale={Boolean(outdated)}
      error={error}
    />
  )
  if (compact || !options.home)
    return (
      <>
        {children?.(items, select)}
        {alerts}
        {message && (
          <p className="sr-only" role="status">
            {message}
          </p>
        )}
      </>
    )
  return (
    <section className="care-center surface" aria-label="오늘의 식물 관리">
      <div className="care-top">
        <h2>
          <Leaf size={17} aria-hidden="true" /> 오늘의 식물 관리
        </h2>
        <Link to="/settings" aria-label="관리 알림 설정">
          설정
        </Link>
      </div>
      {result.status === 'loading' ? (
        <p>일정을 확인하고 있어요.</p>
      ) : result.status === 'error' ? (
        <button type="button" onClick={reload}>
          관리 일정을 다시 불러오기
        </button>
      ) : (
        <>
          {pending.length > 0 && (
            <p className="care-count">
              남은 관리 {pending.length}건
              {needsCheck > 0 && needsCheck < pending.length && (
                <> · 확인 필요 {needsCheck}건</>
              )}
            </p>
          )}
          {!items.length && (
            <p className="care-empty">오늘 확인할 일정이 없어요.</p>
          )}
          {pending.length > 0 && (
            <CareList items={pending.slice(0, 3)} select={select} />
          )}
          {pending.length > 3 && (
            <details>
              <summary>남은 관리 {pending.length - 3}건 더 보기</summary>
              <CareList items={pending.slice(3)} select={select} />
            </details>
          )}
          {other.length > 0 && (
            <details>
              <summary>미룬 일정·건너뛰기·중지 {other.length}건</summary>
              <CareList items={other} select={select} />
            </details>
          )}
          {completed.length > 0 && (
            <details>
              <summary>오늘 완료 {completed.length}건</summary>
              <CareList items={completed} select={select} />
            </details>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
      {alerts}
    </section>
  )
}
