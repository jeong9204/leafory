import { RepositoryError } from '../domain/errors'
import type { CareEvent } from '../domain/models'
import type { Repositories } from '../domain/repositories'
import { localDateKey } from '../domain/calendar'
import { overlappingLight } from '../domain/light-schedule'
import { careInput } from './care-service'

export function recentLight(events: CareEvent[], now = new Date()) {
  return events
    .filter(
      (event) =>
        event.eventType === 'grow_light' &&
        Number.isSafeInteger(event.durationMinutes) &&
        (event.durationMinutes ?? 0) > 0 &&
        new Date(event.occurredAt).getTime() <= now.getTime(),
    )
    .sort(
      (a, b) =>
        b.occurredAt.localeCompare(a.occurredAt) || a.id.localeCompare(b.id),
    )[0]
}

export async function saveRecentLight(
  repos: Repositories,
  options: {
    plantId: string
    sourceId: string
    sourceKind?: 'recent' | 'preset'
    expectedDuration?: number
    dateTime: string
    requestId: string
    completed: boolean
    duplicateConfirmed: boolean
  },
  now = new Date(),
) {
  const {
    plantId,
    sourceId,
    sourceKind,
    expectedDuration,
    dateTime,
    requestId,
    completed,
    duplicateConfirmed,
  } = options
  if (!completed)
    throw new RepositoryError(
      'VALIDATION',
      '식물등 사용을 마쳤는지 확인해 주세요.',
    )
  return repos.runInTransaction(async (tx) => {
    const existing = await tx.careEvents.getById(requestId)
    if (existing) {
      if (existing.plantId !== plantId || existing.eventType !== 'grow_light')
        throw new RepositoryError('CONFLICT', '다른 기록과 ID가 겹쳤어요.')
      return existing
    }
    if (await tx.lightTimer.get())
      throw new RepositoryError(
        'CONFLICT',
        '실행 중이거나 일시정지된 타이머를 먼저 종료해 주세요.',
      )
    const events = await tx.careEvents.listByPlant(plantId)
    const latest = recentLight(events, now)
    const preset =
      sourceKind === 'preset'
        ? await tx.lightPresets.getById(sourceId)
        : undefined
    if (
      sourceKind === 'preset'
        ? !preset || preset.plantId !== plantId
        : !latest || latest.id !== sourceId
    )
      throw new RepositoryError(
        'CONFLICT',
        '선택한 설정이 변경됐어요. 다시 확인해 주세요.',
      )
    const duration =
      sourceKind === 'preset'
        ? preset!.durationMinutes
        : latest!.durationMinutes!
    if (expectedDuration !== undefined && duration !== expectedDuration)
      throw new RepositoryError(
        'CONFLICT',
        '사용 시간이 변경됐어요. 다시 확인해 주세요.',
      )
    const input = careInput({
      eventType: 'grow_light',
      dateTime,
      hours: String(Math.floor(duration / 60)),
      minutes: String(duration % 60),
      memo: '',
    })
    if (new Date(input.occurredAt).getTime() > now.getTime())
      throw new RepositoryError(
        'VALIDATION',
        '미래 시각은 완료 기록으로 등록할 수 없어요.',
      )
    const end = new Date(input.occurredAt)
    if (
      overlappingLight(
        events.filter((e) => e.lightOccurrence),
        new Date(end.getTime() - duration * 60000),
        end,
      )
    )
      throw new RepositoryError(
        'CONFLICT',
        '해당 시간대의 반복 일정 기록이 이미 있어요. 기존 기록을 확인해 주세요.',
      )
    const duplicate = events.some(
      (event) =>
        event.eventType === 'grow_light' &&
        event.durationMinutes === duration &&
        localDateKey(new Date(event.occurredAt)) ===
          localDateKey(new Date(input.occurredAt)),
    )
    if (duplicate && !duplicateConfirmed)
      throw new RepositoryError(
        'CONFLICT',
        '같은 날짜에 같은 사용 시간의 기록이 있어요. 별도 사용 기록인지 확인해 주세요.',
      )
    return tx.careEvents.create({ ...input, plantId, id: requestId })
  })
}
