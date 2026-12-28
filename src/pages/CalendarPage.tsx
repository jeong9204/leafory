import { NavigationLink as Link } from '../components/navigation/NavigationLink'
import { useCallback, useEffect, useState } from 'react'
import { CalendarDays, ChevronRight, Leaf } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { useRepositories } from '../app/repository-context'
import { useRepositoryQuery } from '../hooks/useRepositoryQuery'
import {
  calendarKinds,
  calendarLabels,
  loadCalendar,
} from '../app/calendar-service'
import { localDateKey } from '../domain/calendar'
import { calendarDate } from '../domain/month-calendar'
import { fullDate } from '../lib/dates'
import { DataFeedback } from '../components/plants/DataFeedback'
import { MonthCalendar } from '../components/calendar/MonthCalendar'
import { CareCenter } from '../components/care/CareCenter'
import type { CareItem } from '../domain/care-reminders'
import { monthPlans } from '../domain/calendar-plans'
import { changeKey } from '../app/care-preferences'
import './calendar.css'

export function CalendarPage() {
  return (
    <CareCenter compact>
      {(items, select) => <CalendarView items={items} open={select} />}
    </CareCenter>
  )
}
function CalendarView({
  items,
  open,
}: {
  items: CareItem[]
  open: (item: CareItem) => void
}) {
  const [kind, setKind] = useState('')
  const [plansOn, setPlans] = useState(true)
  const [recordsOn, setRecords] = useState(true)
  const { repositories } = useRepositories()
  const query = useCallback(() => loadCalendar(repositories), [repositories])
  const { result, reload } = useRepositoryQuery(query, true, 'calendar')
  const [params, setParams] = useSearchParams()
  const [now, setNow] = useState(() => new Date())
  const today = localDateKey(now)
  useEffect(() => {
    const refresh = () => setNow(new Date())
    const changed = (e: StorageEvent) => {
      if (e.key === changeKey) reload()
    }
    window.addEventListener('storage', changed)
    let timer: number
    function tick() {
      timer = window.setTimeout(
        () => {
          refresh()
          tick()
        },
        60_000 - (Date.now() % 60_000),
      )
    }
    tick()
    window.addEventListener('focus', refresh)
    return () => {
      window.removeEventListener('storage', changed)
      window.clearTimeout(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [reload])
  const selected = calendarDate(params.get('date'), today)
  function selectDate(date: string) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous)
        next.set('date', date)
        return next
      },
      { replace: true },
    )
  }
  if (result.status === 'loading') return <DataFeedback />
  if (result.status === 'error') return <DataFeedback error retry={reload} />
  const { plants, records, histories } = result.data
  const plantId = plants.some((p) => p.id === params.get('plant'))
    ? params.get('plant')!
    : ''
  const plans = plansOn
    ? monthPlans(
        plants.filter((p) => !plantId || p.id === plantId),
        histories,
        items,
        selected,
        now,
      ).filter((p) => !kind || p.kind === kind)
    : []
  const dayPlans = plans.filter((p) => p.date === selected)
  const filtered = records
    .filter((r) => recordsOn && (!kind || kind === r.kind))
    .filter((record) => !plantId || record.plantId === plantId)
  const daily = filtered.filter((record) => record.date === selected)
  const monthlyCount = filtered.filter((record) =>
    record.date.startsWith(selected.slice(0, 7)),
  ).length
  return (
    <div className="calendar-page">
      <header className="calendar-header">
        <div>
          <p>초록과 함께한 날들</p>
          <h1>
            <CalendarDays aria-hidden="true" />
            관리 캘린더
          </h1>
        </div>
        <button
          className="calendar-today"
          type="button"
          onClick={() => selectDate(today)}
        >
          오늘
        </button>
      </header>
      <div className="calendar-filter">
        <label htmlFor="calendar-plant">함께하는 식물</label>
        <select
          id="calendar-plant"
          value={plantId}
          onChange={(event) => {
            const next = new URLSearchParams(params)
            if (event.target.value) next.set('plant', event.target.value)
            else next.delete('plant')
            setParams(next, { replace: true })
          }}
        >
          <option value="">전체 식물</option>
          {plants.map((plant) => (
            <option value={plant.id} key={plant.id}>
              {plant.name}
            </option>
          ))}
        </select>
      </div>
      <div className="calendar-filter">
        <label htmlFor="calendar-kind">관리 종류</label>
        <select
          id="calendar-kind"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          <option value="">전체 항목</option>
          {calendarKinds.map((k) => (
            <option key={k} value={k}>
              {calendarLabels[k]}
            </option>
          ))}
        </select>
      </div>
      <div className="calendar-layers">
        <label>
          <input
            type="checkbox"
            checked={plansOn}
            onChange={(e) => setPlans(e.target.checked)}
          />
          <span className="plan-marker" /> 관리 일정
        </label>
        <label>
          <input
            type="checkbox"
            checked={recordsOn}
            onChange={(e) => setRecords(e.target.checked)}
          />
          실제 기록
        </label>
      </div>
      <MonthCalendar
        plans={plans}
        selected={selected}
        today={today}
        records={filtered}
        onSelect={selectDate}
      />
      <ul className="calendar-legend" aria-label="기록 유형 범례">
        {calendarKinds.map((kind) => (
          <li key={kind}>
            <span className={`calendar-dot ${kind}`} aria-hidden="true" />
            {calendarLabels[kind]}
          </li>
        ))}
      </ul>
      <p className="calendar-month-count">
        {plans.length > 0 && (
          <>
            이달 일정 {plans.length}건{recordsOn ? ' · ' : ''}
          </>
        )}
        {recordsOn && (
          <>
            이달의 기록 <strong>{monthlyCount}개</strong>
          </>
        )}
      </p>
      <section
        className="calendar-records"
        aria-labelledby="calendar-records-title"
      >
        <div className="calendar-records-heading">
          <h2 id="calendar-records-title">
            <time dateTime={selected}>{fullDate(selected)}</time>
          </h2>
          <span role="status">
            {dayPlans.length > 0 && (
              <>
                일정 {dayPlans.length}건{recordsOn ? ' · ' : ''}
              </>
            )}
            {recordsOn && <>{daily.length}개 기록</>}
          </span>
        </div>
        {dayPlans.length > 0 && (
          <>
            <h3 className="plan-heading">관리 일정 · {dayPlans.length}건</h3>
            <ul aria-label="선택 날짜의 관리 일정">
              {dayPlans.map((p) => {
                const content = (
                  <>
                    <span
                      className={'calendar-dot ' + p.kind}
                      aria-hidden="true"
                    />
                    <span>
                      <strong>
                        {p.name} · {calendarLabels[p.kind]}
                      </strong>
                      <small>{p.detail}</small>
                      <b>{p.label}</b>
                    </span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </>
                )
                return (
                  <li key={p.plantId + p.kind}>
                    {p.item ? (
                      <button
                        className="plan-entry"
                        type="button"
                        onClick={() => {
                          if (p.item) open(p.item)
                        }}
                      >
                        {content}
                      </button>
                    ) : (
                      <Link className="plan-entry" to={'/plants/' + p.plantId}>
                        {content}
                      </Link>
                    )}
                  </li>
                )
              })}
            </ul>
          </>
        )}
        {daily.length > 0 && <h3 className="plan-heading">실제 기록</h3>}
        {daily.length ? (
          <ul aria-label="선택 날짜의 기록">
            {daily.map((record) => (
              <li key={`${record.kind}:${record.id}`}>
                <Link className="calendar-record surface" to={record.href}>
                  <span
                    className={`calendar-dot ${record.kind}`}
                    aria-hidden="true"
                  />
                  <div>
                    <p className="calendar-record-meta">
                      {record.plantName} · {calendarLabels[record.kind]}
                      {record.occurredAt && (
                        <>
                          {' '}
                          ·{' '}
                          <time dateTime={record.occurredAt}>
                            {new Date(record.occurredAt).toLocaleTimeString(
                              'ko-KR',
                              {
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: false,
                              },
                            )}
                          </time>
                        </>
                      )}
                    </p>
                    <h3>
                      {record.title}{' '}
                      {record.kind === 'watering' ||
                      record.kind === 'grow_light'
                        ? '· 완료'
                        : ''}{' '}
                      {record.source?.source === 'auto' ? '· 자동 등록' : ''}
                    </h3>
                    {record.durationMinutes !== undefined && (
                      <p>
                        사용 시간 {Math.floor(record.durationMinutes / 60)}시간{' '}
                        {record.durationMinutes % 60}분
                      </p>
                    )}
                    {record.memo && (
                      <p className="calendar-record-memo">{record.memo}</p>
                    )}
                  </div>
                  <ChevronRight aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        ) : dayPlans.length ? null : (
          <div className="calendar-empty surface">
            <Leaf aria-hidden="true" />
            <h3>
              {!plansOn && !recordsOn
                ? '표시할 항목을 선택해 주세요'
                : !recordsOn
                  ? '이날은 관리 일정이 없어요'
                  : '이날은 아직 기록이 없어요'}
            </h3>

            {!plants.length && <Link to="/plants/new">첫 식물 등록</Link>}
          </div>
        )}
      </section>
    </div>
  )
}
