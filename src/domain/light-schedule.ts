import type { CareEvent, LightConfig, LightSchedule, LocalDate } from './models'
import { localDateKey } from './calendar'
import { shiftDate } from './watering'
import { parseTimerRecord } from '../lib/timer-record-display'

export const dayNames = ['일', '월', '화', '수', '목', '금', '토']
export const repeats = {
  daily: [0, 1, 2, 3, 4, 5, 6],
  weekdays: [1, 2, 3, 4, 5],
  weekend: [0, 6],
}
export const modes = {
  manual: '직접 기록',
  confirm: '완료 확인 후 등록',
  auto: '자동 등록',
} as const

export function minutesAt(time: string) {
  const [h, m] = time.split(':').map(Number)
  return h * 60 + m
}
export function endFromPreset(start: string, minutes: number) {
  if (!start || !Number.isInteger(minutes) || minutes < 1 || minutes >= 1440)
    return ''
  const n = (minutesAt(start) + minutes) % 1440
  return (
    String(Math.floor(n / 60)).padStart(2, '0') +
    ':' +
    String(n % 60).padStart(2, '0')
  )
}
export function plannedMinutes(start: string, end: string) {
  return (minutesAt(end) - minutesAt(start) + 1440) % 1440
}
export function durationLabel(minutes: number) {
  return [
    minutes >= 60 ? Math.floor(minutes / 60) + '시간' : '',
    minutes % 60 ? (minutes % 60) + '분' : '',
  ]
    .filter(Boolean)
    .join(' ')
}

export function occurrence(config: LightConfig, date: LocalDate) {
  const startText = date + 'T' + config.start
  const endText =
    (config.end < config.start ? shiftDate(date, 1) : date) + 'T' + config.end
  const start = new Date(startText)
  const end = new Date(endText)
  // Do not silently shift a nonexistent local time across a DST gap.
  if (
    localDateKey(start) !== date ||
    start.getHours() * 60 + start.getMinutes() !== minutesAt(config.start) ||
    end.getHours() * 60 + end.getMinutes() !== minutesAt(config.end) ||
    end <= start
  )
    return
  return { date, start, end, minutes: plannedMinutes(config.start, config.end) }
}
export type LightSlot = NonNullable<ReturnType<typeof occurrence>>

export function firstStart(config: LightConfig, now: Date) {
  const today = localDateKey(now)
  const slot = occurrence(config, today)
  return slot && slot.start >= now ? today : shiftDate(today, 1)
}

// The cursor is inclusive and only advances in the same transaction as the record.
export function lightAgenda(
  plantId: string,
  s: LightSchedule,
  now: Date,
  limit = 2,
) {
  const today = localDateKey(now)
  const paused = Boolean(s.pausedThrough && s.pausedThrough >= today)
  const skipped = s.skipDate === today
  const pending: LightSlot[] = []
  let next: LightSlot | undefined
  let current: LightSlot | undefined
  const slotFor = (day: string) => {
    if (
      !s.enabled ||
      day < s.from ||
      day === s.skipDate ||
      (s.pausedThrough && day <= s.pausedThrough) ||
      !s.weekdays.includes(new Date(day + 'T12:00:00').getDay())
    )
      return
    return occurrence(s, day)
  }
  // Two slots distinguish a backlog. The care list requests a bounded preview.
  if (s.enabled && !paused && s.mode !== 'manual') {
    for (
      let day = s.from;
      day <= today && pending.length < Math.max(2, limit);
      day = shiftDate(day, 1)
    ) {
      const slot = slotFor(day)
      if (slot && slot.end <= now) pending.push(slot)
    }
  }
  const yesterday = slotFor(shiftDate(today, -1))
  if (yesterday && yesterday.end > now) current = yesterday
  const todaySlot = slotFor(today)
  if (todaySlot && todaySlot.start <= now && todaySlot.end > now)
    current = todaySlot
  if (s.enabled && s.pausedThrough !== '9999-12-31') {
    let day = s.pausedThrough && paused ? shiftDate(s.pausedThrough, 1) : today
    if (day < s.from) day = s.from
    for (let i = 0; i < 15; i++) {
      const slot = slotFor(day)
      if (slot && slot.start > now) {
        next = slot
        break
      }
      if (day === '9999-12-31') break
      day = shiftDate(day, 1)
    }
  }
  const due = pending[0]
  const review = Boolean(
    due &&
    (pending.length > 1 || (s.reviewThrough && due.date <= s.reviewThrough)),
  )
  return {
    plantId,
    scheduleId: s.id,
    todaySlot,
    current,
    next,
    pending: due,
    backlog: pending,
    review,
    skipped,
    paused,
    needsConfirmation: Boolean(due && (s.mode === 'confirm' || review)),
    nextStart: next?.start,
    nextEnd: (current ?? next)?.end,
  }
}

export function overlappingLight(events: CareEvent[], start: Date, end: Date) {
  return events.find((event) => {
    if (event.eventType !== 'grow_light') return false
    const finish = Date.parse(event.occurredAt)
    if (event.lightOccurrence)
      return (
        Date.parse(event.lightOccurrence.startedAt) < end.getTime() &&
        finish > start.getTime()
      )
    const timer = parseTimerRecord(event.memo ?? '')
    const begin =
      timer && Date.parse(timer.endedAt) === finish
        ? Date.parse(timer.startedAt)
        : finish - (event.durationMinutes ?? 0) * 60000
    return begin < end.getTime() && finish > start.getTime()
  })
}

export function slotLabel(slot: LightSlot) {
  return (
    slot.date +
    ' · ' +
    slot.start.toTimeString().slice(0, 5) +
    ' ~ ' +
    (localDateKey(slot.end) !== slot.date ? '다음 날 ' : '') +
    slot.end.toTimeString().slice(0, 5)
  )
}
