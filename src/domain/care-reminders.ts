import type { Plant, CareEvent } from './models'
import { localDateKey } from './calendar'
import { wateringHistory, wateringPlan } from './watering'
import { lightAgenda, overlappingLight } from './light-schedule'
import type { LightSlot } from './light-schedule'

export const careStates = {
  upcoming: '오늘 예정',
  due: '확인 필요',
  overdue: '예정일 지남',
  pending: '완료 확인 대기',
  snoozed: '미루기',
  skipped: '건너뛰기',
  paused: '일시 중지',
  completed: '완료',
} as const
export type CareStatus = keyof typeof careStates
export type CareKind = 'water' | 'start' | 'finish'
export interface CareIntent {
  plantId: string
  scheduleId: string
  kind: CareKind
  date: string
  scheduledAt: Date
  revision?: string
}
export function reminderId(intent: CareIntent) {
  return JSON.stringify([
    intent.plantId,
    intent.scheduleId,
    intent.kind,
    intent.date,
    intent.scheduledAt.getTime(),
    intent.revision,
  ])
}
export interface CareItem extends CareIntent {
  observedDay: string
  id: string
  status: CareStatus
  notify: boolean
  plant: Plant
  slot?: LightSlot
  record?: CareEvent
  history?: ReturnType<typeof wateringHistory>
  plan?: ReturnType<typeof wateringPlan>
  backlog?: LightSlot[]
  conflict?: string
}
export function careForPlant(
  plant: Plant,
  events: CareEvent[],
  now: Date,
  timerPlant?: string,
  includeNextCheck = false,
) {
  const today = localDateKey(now)
  const items: CareItem[] = []
  function add(
    item: Omit<CareItem, 'plantId' | 'id' | 'plant' | 'notify' | 'observedDay'>,
    notify = false,
  ) {
    const data = { ...item, plant, plantId: plant.id, observedDay: today }
    items.push({ ...data, notify, id: reminderId(data) })
  }
  const water = plant.wateringSchedule
  if (water) {
    const history = wateringHistory(events, now)
    const plan = wateringPlan(history, water, now)
    const scheduleId = 'water:' + plant.id
    if (history.last && history.lastDate === today) {
      add({
        scheduleId,
        kind: 'water',
        date: today,
        scheduledAt: new Date(history.last.occurredAt),
        status: 'completed',
        record: history.last,
        history,
        plan,
      })
    }
    if (
      (includeNextCheck || history.lastDate !== today) &&
      plan.date &&
      plan.next &&
      plan.days &&
      history.last &&
      (includeNextCheck || plan.date <= today || plan.override)
    ) {
      const status =
        plan.status === 'overdue'
          ? 'overdue'
          : plan.due
            ? 'due'
            : plan.override?.kind === 'snooze'
              ? 'snoozed'
              : plan.override?.kind === 'skip'
                ? 'skipped'
                : 'upcoming'
      add(
        {
          scheduleId:
            scheduleId +
            ':' +
            history.last.id +
            ':' +
            water.mode +
            ':' +
            plan.days +
            ':' +
            (plan.override?.kind ?? 'base'),
          kind: 'water',
          date: plan.date,
          scheduledAt: plan.next,
          status,
          history,
          plan,
        },
        plan.due,
      )
    }
  }
  const s = plant.lightSchedule
  if (!s) return items
  const agenda = lightAgenda(plant.id, s, now, 10)
  const scheduleId = s.id
  for (const record of events) {
    if (
      record.eventType !== 'grow_light' ||
      (!record.lightOccurrence && s.mode !== 'manual') ||
      Date.parse(record.occurredAt) > now.getTime()
    )
      continue
    const scheduledAt = new Date(record.occurredAt)
    if (localDateKey(scheduledAt) === today)
      add({
        scheduleId: record.lightOccurrence?.scheduleId ?? record.id,
        kind: 'finish',
        date: record.lightOccurrence?.date ?? today,
        scheduledAt,
        status: 'completed',
        record,
      })
  }
  if (!s.enabled || agenda.paused) {
    add({
      kind: 'start',
      scheduleId,
      date: today,
      scheduledAt: new Date(today + 'T' + s.start),
      status: 'paused',
    })
    return items
  }
  if (agenda.skipped) {
    add({
      kind: 'start',
      scheduleId,
      date: today,
      scheduledAt: new Date(today + 'T' + s.start),
      status: 'skipped',
    })
  }
  const due = agenda.pending
  if (due) {
    const conflict =
      timerPlant === plant.id
        ? '실행 중이거나 일시 정지한 타이머가 있어요.'
        : overlappingLight(events, due.start, due.end)
          ? '같은 시간대에 이미 식물등 기록이 있어요.'
          : undefined
    const waiting = agenda.needsConfirmation || Boolean(conflict)
    add(
      {
        scheduleId,
        kind: 'finish',
        slot: due,
        date: due.date,
        scheduledAt: due.end,
        revision: [s.start, s.end, s.mode].join('/'),
        status: conflict ? 'due' : 'pending',
        backlog: agenda.review ? agenda.backlog : undefined,
        conflict,
      },
      waiting && !agenda.review,
    )
  }
  // Current and today's slot may be the same object or separately materialised.
  const starts = new Map<string, LightSlot>()
  for (const slot of [agenda.current, agenda.todaySlot])
    if (slot && slot.end > now) starts.set(slot.date, slot)
  for (const slot of starts.values()) {
    const active = slot.start <= now
    const timerMatches = timerPlant === plant.id
    if (active && overlappingLight(events, slot.start, slot.end)) continue
    add(
      {
        scheduleId,
        kind: 'start',
        date: slot.date,
        scheduledAt: slot.start,
        revision: [s.start, s.end, s.mode].join('/'),
        slot,
        status: active ? 'due' : 'upcoming',
        conflict: timerMatches ? '이 식물의 타이머가 이미 있어요.' : undefined,
      },
      active && !timerMatches,
    )
  }
  return items
}
export function sortCare(items: CareItem[]) {
  const rank: Record<CareStatus, number> = {
    overdue: 0,
    pending: 1,
    due: 1,
    upcoming: 2,
    snoozed: 3,
    skipped: 4,
    paused: 5,
    completed: 6,
  }
  return [...items].sort(
    (a, b) =>
      rank[a.status] - rank[b.status] ||
      a.scheduledAt.getTime() - b.scheduledAt.getTime() ||
      a.id.localeCompare(b.id),
  )
}
