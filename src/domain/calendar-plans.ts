import type { Plant, CareEvent } from './models'
import type { CareItem } from './care-reminders'
import { careStates } from './care-reminders'
import { wateringHistory, wateringPlan } from './watering'
import { calendarMonthCells, calendarWeekday } from './month-calendar'
import {
  dayNames,
  occurrence,
  durationLabel,
  modes,
  overlappingLight,
} from './light-schedule'
import { localDateKey } from './calendar'

export interface CalendarPlan {
  date: string
  plantId: string
  name: string
  kind: 'watering' | 'grow_light'
  label: string
  detail: string
  item?: CareItem
}

// Only the next water check is knowable. Light dates belong to the local start day.
export function monthPlans(
  plants: Plant[],
  histories: Map<string, CareEvent[]>,
  items: CareItem[],
  selected: string,
  now: Date,
) {
  const days = calendarMonthCells(selected).filter((d): d is string => !!d)
  const month = selected.slice(0, 7)
  const today = localDateKey(now)
  const result: CalendarPlan[] = []
  const byPlant = new Map<string, CareItem[]>()
  for (const item of items) {
    if (item.record) continue
    const group = byPlant.get(item.plantId) ?? []
    group.push(item)
    byPlant.set(item.plantId, group)
  }
  for (const plant of plants) {
    const { id: plantId, name, wateringSchedule: w, lightSchedule: s } = plant
    if (!w && !s) continue
    const events = histories.get(plantId) ?? []
    const active = byPlant.get(plantId) ?? []
    if (w) {
      const plan = wateringPlan(wateringHistory(events, now), w, now)
      const date = plan.date
      if (date?.startsWith(month) && plan.days) {
        const item = active.find(
          (i) =>
            i.kind === 'water' &&
            i.date === date &&
            i.plan?.next?.getTime() === plan.next?.getTime(),
        )
        const labels = [
          plan.override?.kind === 'snooze'
            ? '미루기'
            : plan.override?.kind === 'skip'
              ? '건너뛴 후 다음 회차'
              : '',
          plan.status === 'overdue'
            ? '예정일 지남'
            : plan.due
              ? '확인 필요'
              : '예정',
        ]
        result.push({
          date,
          plantId,
          name,
          kind: 'watering',
          label: labels.filter(Boolean).join(' · '),
          detail:
            w.time +
            ' · ' +
            (w.mode === 'manual' ? '직접 설정' : '추천') +
            ' ' +
            plan.days +
            '일 주기',
          item,
        })
      }
    }
    if (!s) continue
    const lights = events.filter((e) => e.eventType === 'grow_light')
    const done = new Set(
      lights.flatMap((e) =>
        e.lightOccurrence?.scheduleId === s.id ? [e.lightOccurrence.date] : [],
      ),
    )
    const cycle =
      s.weekdays.length === 7
        ? '매일'
        : dayNames.filter((_, i) => s.weekdays.includes(i)).join('·') + ' 반복'
    for (const date of days) {
      const skipped = s.skipDate === date
      const paused =
        !!s.pausedThrough && date <= s.pausedThrough && date >= today
      if (
        (!s.enabled && date < today) ||
        (!paused && !skipped && date < s.from) ||
        !s.weekdays.includes(calendarWeekday(date)) ||
        done.has(date)
      )
        continue
      const slot = occurrence(s, date)
      if (!slot) continue
      const item = active.find(
        (i) => i.kind !== 'water' && i.date === date && i.slot,
      )
      const overlap = overlappingLight(lights, slot.start, slot.end)
      // A manual use covers the slot. For a pending confirmation, the conflict
      // is actionable: the user still needs to dismiss it to advance the cursor.
      if (overlap && (!item?.conflict || s.mode === 'manual')) continue
      const label =
        !s.enabled || paused
          ? '일시 중지'
          : skipped
            ? '건너뛰기'
            : item?.conflict
              ? '확인 필요 · ' + item.conflict
              : item
                ? careStates[item.status]
                : slot.end <= now
                  ? s.mode === 'manual'
                    ? '예정일 지남'
                    : '완료 확인 대기'
                  : '예정'
      const detail =
        s.start +
        ' ~ ' +
        (s.end < s.start ? '다음 날 ' : '') +
        s.end +
        ' · ' +
        durationLabel(slot.minutes) +
        ' · ' +
        cycle +
        ' · ' +
        modes[s.mode]
      result.push({
        date,
        plantId,
        name,
        kind: 'grow_light',
        label,
        detail,
        item,
      })
    }
  }
  return result.sort(
    (a, b) =>
      Number(!!b.item) - Number(!!a.item) || a.detail.localeCompare(b.detail),
  )
}
