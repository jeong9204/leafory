// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { testDatabase } from '../test/render-app'
import { applyWateringAction, wateringKey } from './watering-service'
import type { WateringAction } from './watering-service'
import { localDateKey } from '../domain/calendar'
import { wateringHistory, wateringPlan } from '../domain/watering'
import { exportBackup, prepareBackup, restoreBackup } from './backup-service'
import { unzipSync, zipSync } from 'fflate'

let ctx: ReturnType<typeof testDatabase>
let id: string
const now = new Date(2026, 4, 22, 10)
const clock = () => now
const manual = { mode: 'manual', days: 5, time: '09:00' } as const
const rec = { mode: 'recommended', time: '11:20' } as const
beforeEach(async () => {
  ctx = testDatabase()
  id = (await ctx.repos.plants.create({ name: '합성 A', status: 'healthy' })).id
})
afterEach(async () => {
  vi.restoreAllMocks()
  await ctx.db.delete()
})
async function read() {
  const plant = (await ctx.repos.plants.getById(id))!
  const events = await ctx.repos.careEvents.listByPlant(id)
  const history = wateringHistory(events, now)
  return {
    plant,
    events,
    history,
    plan: wateringPlan(history, plant.wateringSchedule, now),
    key: wateringKey(plant, history, now),
  }
}
async function actOn(action: WateringAction) {
  return applyWateringAction(ctx.repos, id, (await read()).key, action, clock)
}
const water = (day: number) =>
  ctx.repos.careEvents.create({
    plantId: id,
    eventType: 'watering',
    occurredAt: new Date(2026, 4, day, 9).toISOString(),
  })
async function setup() {
  await water(12)
  await actOn({ type: 'configure', schedule: manual })
}

it('기본 비활성, 식물별 설정과 추천·직접·해제, 재실행', async () => {
  const other = await ctx.repos.plants.create({
    name: '합성 B',
    status: 'healthy',
  })
  expect((await read()).plant.wateringSchedule).toBeUndefined()
  await expect(
    actOn({ type: 'configure', schedule: rec }),
  ).rejects.toMatchObject({ code: 'VALIDATION' })
  await actOn({ type: 'configure', schedule: manual })
  expect((await read()).plan.date).toBeUndefined()
  await water(2)
  await water(6)
  await water(12)
  await actOn({ type: 'configure', schedule: rec })
  ctx.db.close()
  await ctx.db.open()
  expect((await read()).plan).toMatchObject({ days: 5, date: '2026-05-17' })
  expect(
    (await ctx.repos.plants.getById(other.id))?.wateringSchedule,
  ).toBeUndefined()
  await actOn({ type: 'configure' })
  expect((await read()).plan.status).toBe('inactive')
  expect((await read()).events).toHaveLength(3)
})
it('실제 기록 추가·수정·삭제 시 추천값과 기준 날짜를 새로 계산한다', async () => {
  await water(1)
  await water(5)
  const e = await water(9)
  await actOn({ type: 'configure', schedule: rec })
  expect((await read()).plan.date).toBe('2026-05-13')
  await ctx.repos.careEvents.update(e.id, {
    occurredAt: new Date(2026, 4, 15, 9).toISOString(),
  })
  expect((await read()).plan).toMatchObject({ days: 7, date: '2026-05-22' })
  await ctx.repos.careEvents.delete(e.id)
  expect((await read()).plan.days).toBeUndefined()
  await water(11)
  expect((await read()).plan.date).toBe('2026-05-16')
})
it.each([
  ['tomorrow', '2026-05-23'],
  ['threeDays', '2026-05-25'],
  [{ date: '2026-06-30' }, '2026-06-30'],
] as const)('미루기 %j는 다음 확인일만 바꾼다', async (until, date) => {
  await setup()
  const before = await read()
  await actOn({ type: 'snooze', until, reason: '  외출 중이에요.  ' })
  const after = await read()
  expect(after.plan).toMatchObject({
    date,
    days: 5,
    elapsed: 10,
    override: { kind: 'snooze', reason: '외출 중이에요.' },
  })
  expect(after.events).toEqual(before.events)
  expect(await ctx.repos.queries.totalRecordCount(id)).toBe(1)
  await water(21)
  expect((await read()).plan).toMatchObject({
    date: '2026-05-26',
    override: undefined,
  })
})
it('건너뛰기와 잘못된 날짜는 물주기 기록에 영향을 주지 않는다', async () => {
  await setup()
  for (const date of ['2026-05-22', '2026-05-05', '2026-02-29']) {
    await expect(
      actOn({ type: 'snooze', until: { date } }),
    ).rejects.toMatchObject({ code: 'VALIDATION' })
  }
  await actOn({ type: 'skip' })
  expect((await read()).plan).toMatchObject({
    date: '2026-05-27',
    override: { kind: 'skip' },
  })
  expect((await read()).events).toHaveLength(1)
  await expect(actOn({ type: 'skip' })).rejects.toMatchObject({
    code: 'VALIDATION',
  })
})
it('두 창의 완료 처리 중 한 번만 실제 관리 기록을 만든다', async () => {
  await setup()
  await actOn({ type: 'snooze', until: 'tomorrow' })
  const key = (await read()).key
  const complete = () =>
    applyWateringAction(ctx.repos, id, key, { type: 'complete' }, clock)
  const results = await Promise.allSettled([complete(), complete()])
  expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect((await read()).events).toHaveLength(2)
  expect((await read()).plan).toMatchObject({
    date: '2026-05-27',
    elapsed: 0,
    override: undefined,
  })
  expect(
    (await ctx.repos.queries.recentTimeline(id)).filter(
      (x) => x.recordType === 'care_event',
    ),
  ).toHaveLength(2)
  await expect(actOn({ type: 'complete' })).rejects.toMatchObject({
    code: 'CONFLICT',
  })
})
it('완료 처리 도중 쓰기 실패 시 예외와 관리 기록을 함께 보존한다', async () => {
  await setup()
  await actOn({ type: 'skip' })
  const before = await read()
  vi.spyOn(ctx.repos.plants, 'update').mockRejectedValueOnce(
    new Error('storage'),
  )
  await expect(actOn({ type: 'complete' })).rejects.toThrow()
  expect(await read()).toEqual(before)
})
it('DB v3 재열기와 ZIP v2/v3 복원에 기존 데이터·즐겨찾기·설정을 보존한다', async () => {
  const v2 = await prepareBackup((await exportBackup(ctx.repos)).blob)
  expect(v2.formatVersion).toBe(2)
  await setup()
  await ctx.repos.lightPresets.create({
    plantId: id,
    name: '합성 식물등',
    durationMinutes: 480,
  })
  await actOn({ type: 'snooze', until: 'threeDays', reason: '합성 사유' })
  const diary = await ctx.repos.diaries.create({
    plantId: id,
    entryDate: '2026-05-01',
    condition: 'good',
  })
  const bytes = new Uint8Array([255, 216, 255, 224, 0, 2, 255, 217])
  const photo = await ctx.repos.photos.create({
    plantId: id,
    entryId: diary.id,
    blob: new Blob([bytes], { type: 'image/jpeg' }),
    mimeType: 'image/jpeg',
    capturedAt: now.toISOString(),
    sortOrder: 0,
  })
  const before = await ctx.repos.backup.snapshot()
  const zip = await exportBackup(ctx.repos)
  const v3 = await prepareBackup(zip.blob)
  expect(v3.formatVersion).toBe(3)
  await restoreBackup(ctx.repos, v2)
  expect((await read()).plant.wateringSchedule).toBeUndefined()
  await restoreBackup(ctx.repos, v3)
  expect(await ctx.repos.backup.snapshot()).toEqual(before)
  expect(
    new Uint8Array(
      await (await ctx.repos.photos.getById(photo.id))!.blob.arrayBuffer(),
    ),
  ).toEqual(bytes)
  expect((await read()).plan.date).toBe('2026-05-25')
  const files = unzipSync(new Uint8Array(await zip.blob.arrayBuffer()))
  const meta = JSON.parse(new TextDecoder().decode(files['metadata.json']))
  for (const bad of [
    { ...meta, formatVersion: 2 },
    { ...meta, data: { ...meta.data, careEvents: [] } },
    {
      ...meta,
      data: {
        ...meta.data,
        plants: [
          {
            ...meta.data.plants[0],
            wateringSchedule: { mode: 'manual', days: 0, time: '25:00' },
          },
        ],
      },
    },
  ]) {
    const mutated = zipSync({
      ...files,
      'metadata.json': new TextEncoder().encode(JSON.stringify(bad)),
    })
    await expect(
      prepareBackup(new Blob([new Uint8Array(mutated)])),
    ).rejects.toThrow()
    expect(await ctx.repos.backup.snapshot()).toEqual(before)
  }
  expect(localDateKey(now)).toBe('2026-05-22')
})

it('기준 기록의 메모 수정은 미루기를 유지하고 삭제하면 연결을 정리한다', async () => {
  await setup()
  await actOn({ type: 'snooze', until: 'tomorrow' })
  const e = (await read()).history.last!
  await ctx.repos.careEvents.update(e.id, { memo: '합성 메모' })
  expect((await read()).plan.date).toBe('2026-05-23')
  await ctx.repos.careEvents.delete(e.id)
  expect((await read()).plant.wateringSchedule).toEqual(manual)
  expect((await read()).plan.date).toBeUndefined()
})

it('추천 → 직접 → 추천 전환은 직접 설정 중 바뀐 기록도 반영한다', async () => {
  await water(1)
  await water(5)
  const e = await water(9)
  await actOn({ type: 'configure', schedule: rec })
  expect((await read()).plan.days).toBe(4)
  await actOn({ type: 'configure', schedule: manual })
  await ctx.repos.careEvents.update(e.id, {
    occurredAt: new Date(2026, 4, 15, 9).toISOString(),
  })
  expect((await read()).plan).toMatchObject({ days: 5, date: '2026-05-20' })
  await actOn({ type: 'configure', schedule: rec })
  expect((await read()).plan).toMatchObject({ days: 7, date: '2026-05-22' })
})
it('미룬 날 건너뛴 일정은 다음 확인일에 다시 도래하고 실제 완료로 새 회차가 시작된다', async () => {
  await setup()
  await actOn({ type: 'snooze', until: 'tomorrow' })
  const next = new Date(2026, 4, 23, 10)
  const state = await read()
  const key = wateringKey(state.plant, state.history, next)
  await applyWateringAction(ctx.repos, id, key, { type: 'skip' }, () => next)
  const skipped = await read()
  expect(skipped.events).toEqual(state.events)
  const due = new Date(2026, 4, 28, 10)
  expect(
    wateringPlan(skipped.history, skipped.plant.wateringSchedule, due),
  ).toMatchObject({ status: 'today', due: true })
  await applyWateringAction(
    ctx.repos,
    id,
    wateringKey(skipped.plant, skipped.history, due),
    { type: 'complete' },
    () => due,
  )
  const saved = await read()
  expect(saved.events).toHaveLength(2)
  expect(
    wateringPlan(
      wateringHistory(saved.events, due),
      saved.plant.wateringSchedule,
      due,
    ),
  ).toMatchObject({ date: '2026-06-02', override: undefined })
})
