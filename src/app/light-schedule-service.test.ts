// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import { testDatabase } from '../test/render-app'
import {
  changeLightSchedule,
  registerDueLights,
  scheduleState,
} from './light-schedule-service'
import type { ScheduleAction } from './light-schedule-service'
import type { LightConfig } from '../domain/models'
import {
  lightAgenda,
  repeats,
  endFromPreset,
  occurrence,
  plannedMinutes,
} from '../domain/light-schedule'
import { exportBackup, prepareBackup, restoreBackup } from './backup-service'
import { unzipSync, zipSync } from 'fflate'
import { saveCare } from './care-service'

const at = (d: number, h: number, m = 0) => new Date(2026, 4, d, h, m)
const base: LightConfig = {
  name: '합성 식물등',
  weekdays: repeats.daily,
  enabled: true,
  start: '09:00',
  end: '17:00',
  mode: 'auto',
  memo: '시험',
}
let ctx: ReturnType<typeof testDatabase>
let id: string
beforeEach(async () => {
  ctx = testDatabase()
  id = (await ctx.repos.plants.create({ name: '합성 A', status: 'healthy' })).id
})
afterEach(async () => {
  vi.restoreAllMocks()
  await ctx.db.delete()
})
const plant = async () => (await ctx.repos.plants.getById(id))!
const state = async () => scheduleState(await plant())
const records = () => ctx.repos.careEvents.listByPlant(id)
const run = (now: Date = at(22, 17)) => registerDueLights(ctx.repos, now)
async function act(action: ScheduleAction, now = at(22, 7)) {
  return changeLightSchedule(ctx.repos, id, await state(), action, now)
}
async function set(config: Partial<LightConfig> = {}, now = at(22, 7)) {
  await act({ type: 'save', config: { ...base, ...config } }, now)
}
const agenda = async (now: Date) =>
  lightAgenda(id, (await plant()).lightSchedule!, now)
const done = {
  type: 'confirm',
  date: '2026-05-22',
  start: at(22, 9, 10),
  end: at(22, 16, 50),
  minutes: 420,
} as const

it('기본 비활성·식물별 CRUD와 직접 기록, 일정 삭제 후 과거 기록 보존', async () => {
  const other = await ctx.repos.plants.create({
    name: '합성 B',
    status: 'healthy',
  })
  expect((await plant()).lightSchedule).toBeUndefined()
  await set({ mode: 'manual' })
  expect((await agenda(at(22, 10))).current?.date).toBe('2026-05-22')
  expect(await run()).toBe(0)
  expect((await agenda(at(22, 18))).pending).toBeUndefined()
  expect(
    (await ctx.repos.plants.getById(other.id))?.lightSchedule,
  ).toBeUndefined()
  await set({ mode: 'confirm', name: '새 이름' })
  expect((await plant()).lightSchedule?.name).toBe('새 이름')
  await act(done, at(22, 18))
  const saved = await records()
  expect(saved[0]).toMatchObject({
    occurredAt: done.end.toISOString(),
    durationMinutes: 420,
    lightOccurrence: {
      source: 'confirm',
      date: done.date,
      startedAt: done.start.toISOString(),
    },
  })
  await act({ type: 'delete' }, at(22, 19))
  expect((await plant()).lightSchedule).toBeUndefined()
  expect(await records()).toEqual(saved)
})
it('같은 시각, 비어 있는 요일, 중복 요일과 비정상 시각을 차단한다', async () => {
  for (const bad of [
    { end: '09:00' },
    { weekdays: [] },
    { weekdays: [1, 1] },
    { start: '25:00' },
    { name: '  ' },
  ]) {
    await expect(set(bad)).rejects.toMatchObject({ code: 'VALIDATION' })
  }
  expect(await state()).toBe('null')
})
it('즐겨찾기 변환·평일·주말·직접 선택과 자정 경계를 시작일로 계산한다', async () => {
  expect(endFromPreset('20:30', 480)).toBe('04:30')
  expect(endFromPreset('20:30', 1440)).toBe('')
  expect(plannedMinutes('20:30', '04:30')).toBe(480)
  await set({ weekdays: repeats.weekdays, start: '20:30', end: '04:30' })
  expect((await agenda(at(23, 2))).current?.date).toBe('2026-05-22')
  expect((await agenda(at(23, 2))).nextStart).toEqual(at(25, 20, 30))
  expect(await run(at(23, 4, 29))).toBe(0)
  expect(await run(at(23, 4, 30))).toBe(1)
  expect((await records())[0]).toMatchObject({
    occurredAt: at(23, 4, 30).toISOString(),
    durationMinutes: 480,
    lightOccurrence: { date: '2026-05-22' },
  })
  await set({ weekdays: repeats.weekend }, at(23, 6))
  expect((await agenda(at(23, 7))).nextStart).toEqual(at(23, 9))
  await set({ weekdays: [3] }, at(24, 7))
  expect((await agenda(at(24, 7))).nextStart).toEqual(at(27, 9))
  expect(
    occurrence({ ...base, start: '23:00', end: '01:00' }, '2026-12-31')?.end,
  ).toEqual(new Date(2027, 0, 1, 1))
})
it('저장 전 시작한 회차는 소급하지 않고 실행·재실행 시 종료된 1건만 처리한다', async () => {
  await set({}, at(22, 12))
  expect(await run()).toBe(0)
  ctx.db.close()
  await ctx.db.open()
  expect(await run(at(23, 18))).toBe(1)
  expect(await run(at(23, 19))).toBe(0)
  expect((await records())[0]).toMatchObject({
    lightOccurrence: { source: 'auto', date: '2026-05-23' },
    memo: '시험',
  })
})
it('오늘 건너뛰기, 중지 기간 포함, 수동 재개는 지난 회차를 만들지 않는다', async () => {
  await set()
  await act({ type: 'skipToday' })
  expect(await run()).toBe(0)
  await act({ type: 'pauseUntil', through: '2026-05-24' }, at(23, 7))
  expect(await run(at(24, 21))).toBe(0)
  expect((await agenda(at(24, 7))).nextStart).toEqual(at(25, 9))
  expect(await run(at(25, 17))).toBe(1)
  await act({ type: 'pause' }, at(26, 7))
  expect(await run(at(28, 20))).toBe(0)
  await act({ type: 'resume' }, at(28, 20))
  expect(await run(at(28, 21))).toBe(0)
  expect(await run(at(29, 17))).toBe(1)
  expect((await records()).map((e) => e.lightOccurrence?.date).sort()).toEqual([
    '2026-05-25',
    '2026-05-29',
  ])
})
it('동시 자동 처리와 삭제 후 재실행에도 한 회차를 다시 생성하지 않는다', async () => {
  await set()
  const saved = await Promise.all([run(), run()])
  expect(saved.sort()).toEqual([0, 1])
  const [e] = await records()
  expect(e.lightOccurrence?.source).toBe('auto')
  await ctx.repos.careEvents.update(e.id, {
    durationMinutes: 205,
    memo: '수정',
  })
  expect(await run()).toBe(0)
  await ctx.repos.careEvents.delete(e.id)
  ctx.db.close()
  await ctx.db.open()
  expect(await run()).toBe(0)
  expect(await records()).toHaveLength(0)
})
it('두 탭의 확인 요청은 1건만 기록하며 미래 종료와 사용 시간 초과를 거부한다', async () => {
  await set({ mode: 'confirm' })
  expect(await run()).toBe(0)
  for (const change of [
    { end: at(22, 21) },
    { minutes: 465 },
    { minutes: 0 },
    { start: at(21, 9) },
  ])
    await expect(act({ ...done, ...change }, at(22, 18))).rejects.toMatchObject(
      { code: 'VALIDATION' },
    )
  const expected = await state()
  const submit = () =>
    changeLightSchedule(ctx.repos, id, expected, done, at(22, 18))
  const values = await Promise.allSettled([submit(), submit()])
  expect(values.map((v) => v.status).sort()).toEqual(['fulfilled', 'rejected'])
  expect(await records()).toHaveLength(1)
})
it('실행 중·일시 정지된 타이머와 충돌하면 보류한다', async () => {
  await set()
  const t = await ctx.repos.lightTimer.start(id)
  expect(await run()).toBe(0)
  const paused = await ctx.repos.lightTimer.pause(t.sessionId, t.revision)
  expect(await run()).toBe(0)
  await expect(act(done, at(22, 19))).rejects.toMatchObject({
    code: 'CONFLICT',
  })
  expect(await ctx.repos.lightTimer.get()).toEqual(paused)
  await ctx.repos.lightTimer.discard(paused.sessionId, paused.revision)
  expect(await run()).toBe(1)
})
it('같은 식물의 일부 시간대가 수동 기록과 겹치면 자동 등록을 보류하며 경계는 허용한다', async () => {
  await set()
  await ctx.repos.careEvents.create({
    plantId: id,
    eventType: 'grow_light',
    occurredAt: at(22, 9).toISOString(),
    durationMinutes: 60,
  })
  const e = await ctx.repos.careEvents.create({
    plantId: id,
    eventType: 'grow_light',
    occurredAt: at(22, 18).toISOString(),
    durationMinutes: 120,
  })
  expect(await run()).toBe(0)
  await act({ type: 'dismiss', date: done.date }, at(22, 18))
  await ctx.repos.careEvents.delete(e.id)
  expect(await run()).toBe(0)
  expect(await run(at(23, 17))).toBe(1)
  await expect(
    saveCare(ctx.repos, id, {
      eventType: 'grow_light',
      dateTime: '2026-05-23T17:00',
      minutes: '30',
      hours: '0',
      memo: '',
    }),
  ).rejects.toMatchObject({ code: 'CONFLICT' })
})
it('여러 날 밀린 자동 일정은 한 건씩 사용자 확인을 거치며 마지막도 자동으로 만들지 않는다', async () => {
  await set()
  expect(await run(at(25, 20))).toBe(0)
  for (const d of [22, 23, 24]) {
    const date = '2026-05-' + d
    expect((await agenda(at(25, 20))).pending?.date).toBe(date)
    await act({ type: 'dismiss', date }, at(25, 20))
    expect(await run(at(25, 20))).toBe(0)
  }
  expect((await agenda(at(25, 20))).needsConfirmation).toBe(true)
  expect(await records()).toHaveLength(0)
})
it('저장 도중 일정 갱신 실패 시 기록과 커서가 함께 롤백되고 재시도한다', async () => {
  await set()
  const before = await state()
  vi.spyOn(ctx.repos.plants, 'update').mockRejectedValueOnce(
    new Error('storage'),
  )
  await expect(run()).rejects.toThrow()
  expect(await records()).toEqual([])
  expect(await state()).toBe(before)
  expect(await run()).toBe(1)
})
it('ZIP v4는 완료 출처와 건너뜀을 함께 복원하며 손상 및 이전 형식 위장은 거절한다', async () => {
  await set()
  await run()
  await act({ type: 'skipToday' }, at(23, 7))
  await act({ type: 'pauseUntil', through: '2026-05-25' }, at(23, 7))
  await ctx.repos.lightPresets.create({
    plantId: id,
    name: '합성 즐겨찾기',
    durationMinutes: 480,
  })
  await ctx.repos.plants.update(id, {
    wateringSchedule: { mode: 'manual', time: '08:00', days: 4 },
  })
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
    capturedAt: at(22, 8).toISOString(),
    sortOrder: 0,
  })
  const before = await ctx.repos.backup.snapshot()
  const zip = await exportBackup(ctx.repos)
  const prepared = await prepareBackup(zip.blob)
  expect(prepared.formatVersion).toBe(4)
  await act({ type: 'delete' })
  await restoreBackup(ctx.repos, prepared)
  expect(await ctx.repos.backup.snapshot()).toEqual(before)
  expect(
    new Uint8Array(
      await (await ctx.repos.photos.getById(photo.id))!.blob.arrayBuffer(),
    ),
  ).toEqual(bytes)
  expect(await run(at(25, 20))).toBe(0)
  const files = unzipSync(new Uint8Array(await zip.blob.arrayBuffer()))
  const meta = JSON.parse(new TextDecoder().decode(files['metadata.json']))
  for (const manifest of [
    { ...meta, formatVersion: 3 },
    {
      ...meta,
      data: {
        ...meta.data,
        careEvents: [
          {
            ...meta.data.careEvents[0],
            lightOccurrence: {
              ...meta.data.careEvents[0].lightOccurrence,
              startedAt: at(23, 18).toISOString(),
            },
          },
        ],
      },
    },
    {
      ...meta,
      data: {
        ...meta.data,
        careEvents: [
          ...meta.data.careEvents,
          { ...meta.data.careEvents[0], id: crypto.randomUUID() },
        ],
      },
    },
    {
      ...meta,
      data: {
        ...meta.data,
        plants: [
          {
            ...meta.data.plants[0],
            lightSchedule: {
              ...meta.data.plants[0].lightSchedule,
              weekdays: [9],
            },
          },
        ],
      },
    },
  ]) {
    const bad = zipSync({
      ...files,
      'metadata.json': new TextEncoder().encode(JSON.stringify(manifest)),
    })
    await expect(
      prepareBackup(new Blob([new Uint8Array(bad)])),
    ).rejects.toThrow()
    expect(await ctx.repos.backup.snapshot()).toEqual(before)
  }
  await act({ type: 'delete' })
  expect(
    (await prepareBackup((await exportBackup(ctx.repos)).blob)).formatVersion,
  ).toBe(4)
})

it('자동 등록 후 복원과 재실행, 삭제한 과거 회차 재처리 방지 및 다른 식물 분리', async () => {
  await set()
  expect(await run()).toBe(1)
  const [e] = await records()
  const source = e.lightOccurrence!
  await saveCare(
    ctx.repos,
    id,
    {
      eventType: 'grow_light',
      dateTime: '2026-05-22T17:00',
      hours: '6',
      minutes: '10',
      memo: '편집',
    },
    e.id,
  )
  expect((await records())[0].lightOccurrence).toEqual(source)
  await ctx.repos.careEvents.delete(e.id)
  const prepared = await prepareBackup((await exportBackup(ctx.repos)).blob)
  await restoreBackup(ctx.repos, prepared)
  expect(await run()).toBe(0)
  expect(await records()).toHaveLength(0)
  const b = await ctx.repos.plants.create({ name: '합성 B', status: 'healthy' })
  await changeLightSchedule(
    ctx.repos,
    b.id,
    scheduleState(b),
    { type: 'save', config: base },
    at(23, 6),
  )
  await ctx.repos.lightTimer.start(id)
  expect(await run(at(23, 18))).toBe(1)
  expect(await records()).toHaveLength(0)
  expect(await ctx.repos.careEvents.listByPlant(b.id)).toHaveLength(1)
})
it('한 탭의 변경 이후 오래된 편집·삭제 요청을 차단한다', async () => {
  await set()
  const before = await state()
  await act({ type: 'skipToday' })
  await expect(
    changeLightSchedule(ctx.repos, id, before, { type: 'delete' }, at(22, 8)),
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  expect((await plant()).lightSchedule?.skipDate).toBe('2026-05-22')
})

it('일정 등록 후 삭제해도 ZIP v4의 이전 기록과 회차 구분이 남는다', async () => {
  await set()
  await run()
  await act({ type: 'delete' }, at(22, 18))
  const prepared = await prepareBackup((await exportBackup(ctx.repos)).blob)
  await restoreBackup(ctx.repos, prepared)
  expect((await plant()).lightSchedule).toBeUndefined()
  expect((await records())[0].lightOccurrence).toMatchObject({
    source: 'auto',
    date: done.date,
  })
  expect(await run(at(25, 19))).toBe(0)
})
it('처리한 기록과 인접한 다른 시각의 수동 사용은 허용하며 모드 전환으로 기존 기록을 바꾸지 않는다', async () => {
  await set()
  await run()
  const old = await records()
  await saveCare(ctx.repos, id, {
    eventType: 'grow_light',
    dateTime: '2026-05-22T18:00',
    minutes: '0',
    hours: '1',
    memo: '추가 점등',
  })
  await set({ mode: 'manual' }, at(22, 19))
  expect(await run(at(23, 19))).toBe(0)
  expect(await records()).toHaveLength(2)
  expect(await ctx.repos.careEvents.getById(old[0].id)).toEqual(old[0])
})
