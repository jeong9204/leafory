import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { testDatabase } from '../test/render-app'
import { localDateTime } from './care-service'
import { loadPlant } from './plant-service'
import { loadCalendar } from './calendar-service'
import { loadBookshelf } from './bookshelf-service'
import { localDateKey } from '../domain/calendar'
import { recentLight, saveRecentLight } from './recent-light-service'

let context: ReturnType<typeof testDatabase>
let plantId: string
const now = new Date('2026-01-10T12:00:00Z')
beforeEach(async () => {
  context = testDatabase()
  plantId = (
    await context.repos.plants.create({ name: '합성 식물', status: 'healthy' })
  ).id
})
afterEach(async () => context.db.delete())
async function makeLight(id: string, time: string, durationMinutes: number) {
  return context.repos.careEvents.create({
    plantId: id,
    eventType: 'grow_light',
    occurredAt: time,
    durationMinutes,
  })
}
const options = (sourceId: string) => ({
  plantId,
  sourceId,
  dateTime: localDateTime(now),
  requestId: crypto.randomUUID(),
  completed: true,
  duplicateConfirmed: false,
})
describe('최근 식물등 빠른 기록', () => {
  it('식물별 최신 완료 기록만 선택하고 기존 기록을 보존한다', async () => {
    const old = await makeLight(plantId, '2026-01-01T23:30:00Z', 480)
    const latest = await makeLight(plantId, '2026-01-02T01:00:00Z', 90)
    await makeLight(plantId, '2027-01-02T01:00:00Z', 10)
    const other = await context.repos.plants.create({
      name: '다른 식물',
      status: 'healthy',
    })
    await makeLight(other.id, '2026-01-09T01:00:00Z', 30)
    expect(
      recentLight(await context.repos.careEvents.listByPlant(plantId), now)?.id,
    ).toBe(latest.id)
    const event = await saveRecentLight(context.repos, options(latest.id), now)
    expect(event).toMatchObject({
      plantId,
      eventType: 'grow_light',
      durationMinutes: 90,
      occurredAt: now.toISOString(),
    })
    expect(
      (await loadCalendar(context.repos)).records.some(
        (record) => record.id === event.id,
      ),
    ).toBe(true)
    expect(
      (await loadBookshelf(context.repos, localDateKey(now))).views.find(
        (view) => view.plant.id === plantId,
      )?.lightMinutes,
    ).toBe(90)
    expect(await context.repos.careEvents.getById(old.id)).toEqual(old)
    expect(await context.repos.careEvents.getById(latest.id)).toEqual(latest)
    expect(
      (await loadPlant(context.repos, plantId)).entries.some(
        (entry) => entry.careEventId === event.id,
      ),
    ).toBe(true)
  })
  it('중복 요청은 한 번만 저장하고 같은 날 별도 기록은 명시적으로 확인한다', async () => {
    const original = await makeLight(plantId, '2026-01-01T01:00:00Z', 480)
    const request = options(original.id)
    const first = await saveRecentLight(context.repos, request, now)
    expect((await saveRecentLight(context.repos, request, now)).id).toBe(
      first.id,
    )
    await expect(
      saveRecentLight(context.repos, options(first.id), now),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await expect(
      saveRecentLight(
        context.repos,
        { ...options(first.id), duplicateConfirmed: true },
        now,
      ),
    ).resolves.toMatchObject({ durationMinutes: 480 })
  })
  it('완료 확인과 미래 시각, 타이머 상태를 저장 트랜잭션에서 검사한다', async () => {
    const original = await makeLight(plantId, '2026-01-01T01:00:00Z', 480)
    const request = options(original.id)
    await expect(
      saveRecentLight(context.repos, { ...request, completed: false }, now),
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      saveRecentLight(
        context.repos,
        {
          ...request,
          dateTime: localDateTime(new Date(now.getTime() + 3600000)),
        },
        now,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    const timer = await context.repos.lightTimer.start(plantId)
    await expect(
      saveRecentLight(context.repos, request, now),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await context.repos.lightTimer.pause(timer.sessionId, timer.revision)
    await expect(
      saveRecentLight(context.repos, request, now),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await context.repos.careEvents.listByPlant(plantId)).toHaveLength(1)
  })
  it('다른 식물의 기록과 오래된 원본을 거부한다', async () => {
    const first = await makeLight(plantId, '2026-01-01T01:00:00Z', 480)
    await makeLight(plantId, '2026-01-02T01:00:00Z', 60)
    await expect(
      saveRecentLight(context.repos, options(first.id), now),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    const other = await context.repos.plants.create({
      name: '다른 식물',
      status: 'healthy',
    })
    await expect(
      saveRecentLight(
        context.repos,
        { ...options(first.id), plantId: other.id },
        now,
      ),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
  })
  it('저장 실패 후 기존 기록을 보존하고 같은 요청을 재시도한다', async () => {
    const original = await makeLight(plantId, '2026-01-01T01:00:00Z', 480)
    const request = options(original.id)
    const failure = vi
      .spyOn(context.repos.careEvents, 'create')
      .mockRejectedValueOnce(new Error('synthetic failure'))
    await expect(
      saveRecentLight(context.repos, request, now),
    ).rejects.toBeDefined()
    expect(await context.repos.careEvents.listByPlant(plantId)).toEqual([
      original,
    ])
    await expect(
      saveRecentLight(context.repos, request, now),
    ).resolves.toMatchObject({ id: request.requestId, durationMinutes: 480 })
    failure.mockRestore()
  })
})
