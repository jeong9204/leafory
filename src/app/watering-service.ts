import type { Repositories } from '../domain/repositories'
import type { Plant, WateringConfig } from '../domain/models'
import { RepositoryError } from '../domain/errors'
import { localDateKey } from '../domain/calendar'
import { shiftDate, wateringHistory, wateringPlan } from '../domain/watering'
import type { WateringHistory } from '../domain/watering'
import { invalid, validateDate, validateSchedule } from '../domain/validation'

export type WateringAction =
  | { type: 'configure'; schedule?: WateringConfig }
  | { type: 'complete' }
  | { type: 'skip' }
  | {
      type: 'snooze'
      until: 'tomorrow' | 'threeDays' | { date: string }
      reason?: string
    }

// Re-read in the same write transaction so two windows cannot finish one check twice.
export function wateringKey(plant: Plant, history: WateringHistory, now: Date) {
  return JSON.stringify([
    plant.id,
    plant.wateringSchedule,
    history.last?.id,
    history.last?.occurredAt,
    history.recommendation,
    localDateKey(now),
  ])
}

export async function applyWateringAction(
  repos: Repositories,
  plantId: string,
  expected: string,
  action: WateringAction,
  clock = () => new Date(),
) {
  return repos.runInTransaction(async (tx) => {
    const plant = await tx.plants.getById(plantId)
    if (!plant) throw new RepositoryError('NOT_FOUND', '식물을 찾을 수 없어요.')
    const events = await tx.careEvents.listByPlant(plantId)
    const now = clock()
    const history = wateringHistory(events, now)
    if (wateringKey(plant, history, now) !== expected)
      throw new RepositoryError(
        'CONFLICT',
        '물주기 일정이 바뀌었어요. 다시 확인해 주세요.',
      )
    const { last, lastDate, recommendation } = history
    const schedule = plant.wateringSchedule
    const today = localDateKey(now)
    if (action.type === 'configure') {
      const config = action.schedule
      if (config) {
        validateSchedule(config)
        if ('exception' in config) invalid('주기와 시각만 설정해 주세요.')
        if (config.mode === 'recommended' && !recommendation)
          invalid('기록이 부족해요. 직접 주기를 설정해 주세요.')
      }
      return tx.plants.update(plantId, { wateringSchedule: config })
    }
    if (!schedule) invalid('먼저 확인 일정을 설정해 주세요.')
    if (action.type === 'complete') {
      if (lastDate === today)
        throw new RepositoryError(
          'CONFLICT',
          '오늘은 이미 물주기를 기록했어요.',
        )
      const event = await tx.careEvents.create({
        plantId,
        eventType: 'watering',
        occurredAt: now.toISOString(),
      })
      if (schedule.exception) {
        const { exception: _exception, ...config } = schedule
        void _exception
        await tx.plants.update(plantId, { wateringSchedule: config })
      }
      return event
    }
    const plan = wateringPlan(history, schedule, now)
    if (!last || !plan.date || !plan.days || plan.date > today)
      invalid('확인할 일정이 없어요.')
    let date: string
    let reason: string | undefined
    if (action.type === 'skip') {
      date = shiftDate(today, plan.days)
    } else {
      date =
        typeof action.until === 'object'
          ? action.until.date
          : shiftDate(today, action.until === 'tomorrow' ? 1 : 3)
      validateDate(date)
      if (date <= today) invalid('내일 이후의 날짜를 선택해 주세요.')
      reason = action.reason?.trim() || undefined
    }
    return tx.plants.update(plantId, {
      wateringSchedule: {
        ...schedule,
        exception: {
          kind: action.type,
          eventId: last.id,
          occurredAt: last.occurredAt,
          date,
          reason,
        },
      },
    })
  })
}
