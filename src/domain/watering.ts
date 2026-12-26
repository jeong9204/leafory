import type { CareEvent, LocalDate, WateringSchedule } from './models'
import { calendarDaysBetween, localDateKey } from './calendar'

export const snoozeReasons = [
  '흙이 아직 촉촉해요.',
  '식물 상태가 괜찮아요.',
  '최근 분갈이를 했어요.',
  '외출 중이에요.',
] as const

export function shiftDate(date: LocalDate, days: number) {
  const result = new Date(date + 'T00:00:00Z')
  result.setUTCDate(result.getUTCDate() + days)
  return result.toISOString().slice(0, 10)
}

function season(date: LocalDate) {
  return Math.floor((Number(date.slice(5, 7)) % 12) / 3)
}

// Callers supply one plant's records. Same-day waterings count as one observation.
export function wateringHistory(events: CareEvent[], now: Date) {
  const days = new Map<string, CareEvent>()
  for (const event of events) {
    if (event.eventType !== 'watering') continue
    const instant = new Date(event.occurredAt)
    if (!Number.isFinite(instant.getTime()) || instant > now) continue
    const date = localDateKey(instant)
    const previous = days.get(date)
    if (
      !previous ||
      instant.getTime() > Date.parse(previous.occurredAt) ||
      (instant.getTime() === Date.parse(previous.occurredAt) &&
        event.id > previous.id)
    )
      days.set(date, event)
  }
  const dates = Array.from(days.keys()).sort().reverse()
  const today = localDateKey(now)
  const intervals: number[] = []
  const seasonal: number[] = []
  for (let i = 1; i < dates.length; i++) {
    const gap = calendarDaysBetween(dates[i], dates[i - 1])
    if (gap < 1 || gap > 365) continue
    if (intervals.length < 6) intervals.push(gap)
    if (
      season(dates[i]) === season(today) &&
      season(dates[i - 1]) === season(today) &&
      gap < 92 &&
      seasonal.length < 6
    )
      seasonal.push(gap)
  }
  const useSeason = seasonal.length >= 4
  const sample = useSeason ? seasonal : intervals
  const sorted = [...sample].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  const recommendation =
    sample.length >= 2
      ? Math.round((sorted[middle] + sorted[sorted.length - 1 - middle]) / 2)
      : undefined
  return {
    last: days.get(dates[0]),
    lastDate: dates[0] as LocalDate | undefined,
    recommendation,
    sample,
    useSeason,
  }
}

export type WateringHistory = ReturnType<typeof wateringHistory>

export function wateringPlan(
  history: WateringHistory,
  schedule: WateringSchedule | undefined,
  now: Date,
) {
  const today = localDateKey(now)
  const { last, lastDate, recommendation } = history
  const days =
    schedule?.mode === 'manual'
      ? schedule.days
      : schedule
        ? recommendation
        : undefined
  const elapsed = lastDate ? calendarDaysBetween(lastDate, today) : undefined
  const exception = schedule?.exception
  const override =
    exception &&
    exception.eventId === last?.id &&
    exception.occurredAt === last.occurredAt
      ? exception
      : undefined
  const date =
    override?.date ?? (lastDate && days ? shiftDate(lastDate, days) : undefined)
  const next =
    date && schedule ? new Date(date + 'T' + schedule.time + ':00') : undefined
  const status = !date
    ? 'inactive'
    : date < today
      ? 'overdue'
      : date === today
        ? 'today'
        : 'upcoming'
  return {
    days,
    elapsed,
    date,
    next,
    status,
    override,
    due: Boolean(next && next <= now),
  }
}
