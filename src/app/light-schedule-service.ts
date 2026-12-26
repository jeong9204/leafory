import type { LightConfig, LightSchedule, Plant } from '../domain/models'
import type { Repositories } from '../domain/repositories'
import { RepositoryError } from '../domain/errors'
import { localDateKey } from '../domain/calendar'
import {
  firstStart,
  lightAgenda,
  overlappingLight,
} from '../domain/light-schedule'
import { shiftDate } from '../domain/watering'
import {
  invalid,
  validateDate,
  validateLightSchedule,
} from '../domain/validation'

export type ScheduleAction =
  | { type: 'save'; config: LightConfig }
  | { type: 'delete' | 'pause' | 'resume' }
  | { type: 'skipToday'; date?: string }
  | { type: 'pauseUntil'; through: string }
  | { type: 'dismiss'; date: string }
  | { type: 'confirm'; date: string; start: Date; end: Date; minutes: number }

function conflict(message: string): never {
  throw new RepositoryError('CONFLICT', message)
}

export function scheduleState(plant: Plant) {
  return JSON.stringify(plant.lightSchedule ?? null)
}

export function changeLightSchedule(
  repos: Repositories,
  plantId: string,
  expected: string,
  action: ScheduleAction,
  now = new Date(),
) {
  return repos.runInTransaction(async (tx) => {
    const plant = await tx.plants.getById(plantId)
    if (!plant || expected !== scheduleState(plant))
      conflict('일정이 변경됐어요. 다시 확인해 주세요.')
    const schedule = plant.lightSchedule
    const today = localDateKey(now)
    const save = (lightSchedule?: LightSchedule) =>
      tx.plants.update(plantId, { lightSchedule })
    if (action.type === 'save') {
      const config = action.config
      const value: LightSchedule = {
        ...config,
        id: schedule?.id ?? crypto.randomUUID(),
        from: today,
      }
      validateLightSchedule(value)
      value.from = firstStart(config, now)
      if (
        schedule &&
        schedule.from > value.from &&
        schedule.from <= shiftDate(today, 1)
      )
        value.from = schedule.from
      return save({
        ...value,
        skipDate: schedule?.skipDate,
        pausedThrough: schedule?.pausedThrough,
      })
    }
    if (!schedule) conflict('반복 일정이 없어요.')
    if (action.type === 'delete') return save()
    if (action.type === 'resume')
      return save({
        ...schedule,
        enabled: true,
        pausedThrough: undefined,
        from: firstStart(schedule, now),
      })
    if (action.type === 'pause')
      return save({ ...schedule, enabled: false, pausedThrough: undefined })
    if (action.type === 'pauseUntil') {
      validateDate(action.through)
      if (action.through < today || action.through > '9999-12-15')
        invalid('오늘 이후의 종료일을 선택해 주세요.')
      return save({
        ...schedule,
        enabled: true,
        pausedThrough: action.through,
        from: shiftDate(action.through, 1),
      })
    }
    const agenda = lightAgenda(plant.id, schedule, now)
    if (action.type === 'skipToday') {
      const date = action.date ?? today
      const slot = date === today ? agenda.todaySlot : agenda.current
      if (!slot || slot.date !== date || slot.end <= now)
        invalid('건너뛸 일정이 없어요.')
      if (
        schedule.skipDate &&
        schedule.skipDate !== date &&
        schedule.from <= schedule.skipDate &&
        agenda.pending
      )
        conflict('미처리 회차를 먼저 확인해 주세요.')
      return save({ ...schedule, skipDate: date })
    }
    if (action.type === 'confirm' || action.type === 'dismiss') {
      const slot = agenda.pending
      if (!slot || slot.date !== action.date)
        conflict('이미 처리했거나 확인할 일정이 없어요.')
      return finish(tx, plant, schedule, now, action)
    }
  })
}

type Finish =
  Extract<ScheduleAction, { type: 'confirm' | 'dismiss' }> | { type: 'auto' }

// Every caller holds a Dexie rw transaction. A deleted event cannot rewind the cursor.
async function finish(
  tx: Repositories,
  plant: Plant,
  s: LightSchedule,
  now: Date,
  action: Finish,
) {
  const { pending: slot, review } = lightAgenda(plant.id, s, now)
  if (!slot) return false
  const automatic = action.type === 'auto'
  if (automatic && (s.mode !== 'auto' || review)) return false
  if (action.type !== 'dismiss') {
    const { start, end, minutes } = action.type === 'confirm' ? action : slot
    if (
      !Number.isFinite(start.getTime()) ||
      !Number.isFinite(end.getTime()) ||
      start >= end ||
      end > now ||
      localDateKey(start) !== slot.date ||
      !Number.isSafeInteger(minutes) ||
      minutes < 1 ||
      minutes > Math.round((end.getTime() - start.getTime()) / 60000)
    )
      invalid('완료된 시간 범위 안에서 사용 시간을 확인해 주세요.')
    const timer = await tx.lightTimer.get()
    if (timer?.plantId === plant.id) {
      if (automatic) return false
      conflict('이 식물의 타이머를 먼저 종료해 주세요.')
    }
    const events = await tx.careEvents.listByPlant(plant.id)
    if (
      events.some(
        (e) =>
          e.lightOccurrence?.scheduleId === s.id &&
          e.lightOccurrence.date === slot.date,
      ) ||
      overlappingLight(events, start, end)
    ) {
      if (automatic) return false
      conflict(
        '같은 시간대의 식물등 기록이 있어요. 기존 기록을 확인하고 이번 회차를 건너뛰세요.',
      )
    }
    await tx.careEvents.create({
      plantId: plant.id,
      eventType: 'grow_light',
      occurredAt: end.toISOString(),
      durationMinutes: minutes,
      memo: s.memo,
      lightOccurrence: {
        startedAt: start.toISOString(),
        scheduleId: s.id,
        date: slot.date,
        source: automatic ? 'auto' : 'confirm',
      },
    })
  }
  await tx.plants.update(plant.id, {
    lightSchedule: {
      ...s,
      from: shiftDate(slot.date, 1),
      reviewThrough: review ? localDateKey(now) : s.reviewThrough,
    },
  })
  return true
}

export async function registerDueLights(repos: Repositories, now = new Date()) {
  const plants = await repos.plants.listAutoLights()
  let saved = 0
  for (const plant of plants) {
    const s = plant.lightSchedule
    if (
      s?.enabled &&
      s.mode === 'auto' &&
      lightAgenda(plant.id, s, now).pending
    ) {
      const done = await repos.runInTransaction(async (tx) => {
        const current = await tx.plants.getById(plant.id)
        if (
          !current?.lightSchedule ||
          scheduleState(current) !== scheduleState(plant)
        )
          return false
        return finish(tx, current, current.lightSchedule, now, { type: 'auto' })
      })
      if (done) saved++
    }
  }
  return saved
}
