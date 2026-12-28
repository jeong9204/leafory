import { localDateKey } from '../domain/calendar'
import type { Repositories } from '../domain/repositories'
import { careForPlant, sortCare } from '../domain/care-reminders'
import type { CareItem } from '../domain/care-reminders'
import { wateringKey, applyWateringAction } from './watering-service'
import type { WateringAction } from './watering-service'
import { scheduleState, changeLightSchedule } from './light-schedule-service'
import type { ScheduleAction } from './light-schedule-service'
import { RepositoryError } from '../domain/errors'

export async function loadCareList(
  repos: Repositories,
  clock = () => new Date(),
  includeNextCheck = false,
) {
  const plants = await repos.plants.listScheduled()
  if (!plants.length) return []
  const timer = await repos.lightTimer.get()
  const rows = await Promise.all(
    plants.map((p) => repos.careEvents.listByPlant(p.id)),
  )
  const now = clock()
  return sortCare(
    plants.flatMap((p, i) =>
      careForPlant(p, rows[i], now, timer?.plantId, includeNextCheck),
    ),
  )
}

type Response =
  | Exclude<WateringAction, { type: 'configure' }>
  | Extract<ScheduleAction, { type: 'confirm' | 'dismiss' }>
  | { type: 'skipToday' }
export async function answerReminder(
  repos: Repositories,
  item: CareItem,
  action: Response,
  clock = () => new Date(),
) {
  const now = clock()
  if (item.observedDay !== localDateKey(now))
    throw new RepositoryError(
      'CONFLICT',
      '날짜가 바뀌었어요. 목록을 다시 확인해 주세요.',
    )
  if (
    item.kind === 'water' &&
    item.history &&
    (action.type === 'complete' ||
      action.type === 'snooze' ||
      action.type === 'skip')
  ) {
    if (!item.plan?.due || item.scheduledAt > now)
      throw new RepositoryError('CONFLICT', '아직 확인 시각이 되지 않았어요.')
    return applyWateringAction(
      repos,
      item.plantId,
      wateringKey(item.plant, item.history, now),
      action,
      clock,
    )
  }
  if (item.kind === 'start' && action.type === 'skipToday') {
    if (!item.slot || now < item.slot.start || now >= item.slot.end)
      throw new RepositoryError(
        'CONFLICT',
        '시작 확인 시간이 바뀌었어요. 목록을 다시 확인해 주세요.',
      )
    return changeLightSchedule(
      repos,
      item.plantId,
      scheduleState(item.plant),
      { type: 'skipToday', date: item.date },
      now,
    )
  }
  if (
    item.kind === 'finish' &&
    (action.type === 'dismiss' || action.type === 'confirm') &&
    action.date === item.date
  ) {
    return changeLightSchedule(
      repos,
      item.plantId,
      scheduleState(item.plant),
      action,
      now,
    )
  }
  throw new RepositoryError('CONFLICT', '현재 확인할 회차가 아니에요.')
}
