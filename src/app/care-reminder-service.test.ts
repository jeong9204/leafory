import { monthPlans } from '../domain/calendar-plans'
import { loadCalendar } from './calendar-service'
// @vitest-environment node
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { testDatabase } from '../test/render-app'
import type { Plant, LightSchedule } from '../domain/models'
import { careForPlant, sortCare } from '../domain/care-reminders'
import { loadCareList, answerReminder } from './care-reminder-service'
import { exportBackup, prepareBackup, restoreBackup } from './backup-service'
import { registerDueLights } from './light-schedule-service'
import { repeats } from '../domain/light-schedule'

let ctx: ReturnType<typeof testDatabase>
let p: Plant
const at = (day: number, h: number, m = 0) => new Date(2026, 4, day, h, m)
const light = (): LightSchedule => ({
  id: crypto.randomUUID(),
  name: '아침등',
  start: '09:00',
  end: '17:00',
  weekdays: repeats.daily,
  enabled: true,
  from: '2026-05-22',
  mode: 'confirm',
})
const water = { mode: 'manual', days: 5, time: '09:00' } as const
beforeEach(async () => {
  ctx = testDatabase()
  p = await ctx.repos.plants.create({
    name: '합성 A',
    status: 'healthy',
    wateringSchedule: water,
    lightSchedule: light(),
  })
  await ctx.repos.careEvents.create({
    plantId: p.id,
    eventType: 'watering',
    occurredAt: at(17, 14).toISOString(),
  })
})
afterEach(async () => {
  vi.restoreAllMocks()
  await ctx.db.delete()
})
const read = (now = at(22, 10)) => loadCareList(ctx.repos, () => now)
const entry = async (kind: 'water' | 'start' | 'finish', now = at(22, 10)) =>
  (await read(now)).find((i) => i.kind === kind)!
const events = () => ctx.repos.careEvents.listByPlant(p.id)
it('미래 시각에서 한 분 경계에 두 가지 확인 대상, 종료 시각에 별도 ID를 반환한다', async () => {
  const before = await read(at(22, 8, 59))
  expect(before.map((i) => i.status)).toEqual(['upcoming', 'upcoming'])
  expect(before.some((i) => i.notify)).toBe(false)
  const due = await read(at(22, 9))
  expect(
    due
      .filter((i) => i.notify)
      .map((i) => i.kind)
      .sort(),
  ).toEqual(['start', 'water'])
  expect(due.map((i) => i.id)).toEqual(before.map((i) => i.id))
  const end = await read(at(22, 17))
  expect(end.find((i) => i.kind === 'finish')).toMatchObject({
    status: 'pending',
    notify: true,
  })
  expect(end.find((i) => i.kind === 'start')).toBeUndefined()
  expect(end[0].id).not.toBe(due.find((i) => i.kind === 'start')!.id)
})
it('예정일 초과 우선, 미활성·비활성·삭제 후 일정과 기록을 혼합하지 않는다', async () => {
  const b = await ctx.repos.plants.create({
    name: '합성 B',
    status: 'healthy',
    wateringSchedule: water,
  })
  await ctx.repos.careEvents.create({
    plantId: b.id,
    eventType: 'watering',
    occurredAt: at(15, 18).toISOString(),
  })
  expect((await read())[0]).toMatchObject({
    plantId: b.id,
    status: 'overdue',
    notify: true,
  })
  await ctx.repos.plants.update(b.id, { wateringSchedule: undefined })
  expect((await read()).every((i) => i.plantId === p.id)).toBe(true)
  expect(careForPlant(b, [], at(22, 12))).toEqual([])
  await ctx.repos.plants.delete(p.id)
  expect(await read()).toEqual([])
})
it.each([
  ['tomorrow', 23],
  ['threeDays', 25],
  [{ date: '2026-05-30' }, 30],
] as const)(
  '미루기 %j 후 시간과 사유를 보존하고 다시 노출한다',
  async (until, day) => {
    const first = await entry('water')
    const original = await events()
    await answerReminder(
      ctx.repos,
      first,
      { type: 'snooze', until, reason: '흙 상태 확인' },
      () => at(22, 10),
    )
    const snoozed = await entry('water')
    expect(snoozed).toMatchObject({
      status: 'snoozed',
      notify: false,
      scheduledAt: at(day, 9),
      plan: { override: { reason: '흙 상태 확인' } },
    })
    expect((await entry('water', at(day, 8, 59))).notify).toBe(false)
    expect((await entry('water', at(day, 9))).notify).toBe(true)
    expect(first.id).not.toBe(snoozed.id)
    expect(await events()).toEqual(original)
  },
)
it('건너뛰기는 주기만큼 뒤로 이동하고 실제 물주기로 저장하지 않는다', async () => {
  const initial = await entry('water')
  await answerReminder(ctx.repos, initial, { type: 'skip' }, () => at(22, 10))
  expect(await entry('water')).toMatchObject({
    status: 'skipped',
    scheduledAt: at(27, 9),
    notify: false,
  })
  expect(await events()).toHaveLength(1)
  await expect(
    answerReminder(ctx.repos, initial, { type: 'complete' }, () => at(22, 10)),
  ).rejects.toMatchObject({ code: 'CONFLICT' })
})
it('동시 완료 요청과 날짜 변경 후 오래된 창을 거절한다', async () => {
  const initial = await entry('water')
  const complete = () =>
    answerReminder(ctx.repos, initial, { type: 'complete' }, () => at(22, 11))
  await expect(
    answerReminder(ctx.repos, initial, { type: 'complete' }, () => at(23, 11)),
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  const results = await Promise.allSettled([complete(), complete()])
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  expect(await events()).toHaveLength(2)
  expect(await entry('water', at(22, 12))).toMatchObject({
    status: 'completed',
    notify: false,
    plan: { date: '2026-05-27' },
  })
})
it('저장 오류는 대기 상태를 유지하고 이전 기록 보존 후 재시도한다', async () => {
  const i = await entry('water')
  vi.spyOn(ctx.repos.careEvents, 'create').mockRejectedValueOnce(
    new Error('storage'),
  )
  const act = () =>
    answerReminder(ctx.repos, i, { type: 'complete' }, () => at(22, 11))
  await expect(act()).rejects.toThrow()
  expect((await entry('water')).id).toBe(i.id)
  expect(await events()).toHaveLength(1)
  await act()
  expect(await events()).toHaveLength(2)
})
it('자정 이후에는 전날 시작 회차만 건너뛰고 오늘 저녁 회차를 유지한다', async () => {
  await ctx.repos.plants.update(p.id, {
    lightSchedule: { ...light(), start: '22:00', end: '04:00' },
  })
  const overnight = await entry('start', at(23, 1))
  expect(overnight.slot?.end).toEqual(at(23, 4))
  await answerReminder(ctx.repos, overnight, { type: 'skipToday' }, () =>
    at(23, 1),
  )
  expect(
    (await read(at(23, 5))).filter((i) => i.kind !== 'water'),
  ).toMatchObject([{ date: '2026-05-23', status: 'upcoming' }])
  expect(await events()).toHaveLength(1)
})
it('동일 회차 확인과 자동 등록의 완료 목록에 출처를 남긴다', async () => {
  const slot = await entry('finish', at(22, 18))
  const submit = () =>
    answerReminder(
      ctx.repos,
      slot,
      {
        type: 'confirm',
        date: slot.date,
        start: at(22, 9, 20),
        end: at(22, 16),
        minutes: 300,
      },
      () => at(22, 18),
    )
  const results = await Promise.allSettled([submit(), submit()])
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  expect(await entry('finish', at(22, 19))).toMatchObject({
    status: 'completed',
    notify: false,
    record: { durationMinutes: 300, lightOccurrence: { source: 'confirm' } },
  })
  const next = { ...light(), mode: 'auto' as const, from: '2026-05-23' }
  await ctx.repos.plants.update(p.id, { lightSchedule: next })
  expect(await registerDueLights(ctx.repos, at(23, 20))).toBe(1)
  expect(await entry('finish', at(23, 20))).toMatchObject({
    status: 'completed',
    record: { lightOccurrence: { source: 'auto' } },
  })
})
it('타이머 및 수동 기록과 겹친 자동 일정을 확인 필요로 구분한다', async () => {
  await ctx.repos.plants.update(p.id, {
    lightSchedule: { ...light(), mode: 'auto' },
  })
  const t = await ctx.repos.lightTimer.start(p.id)
  expect(await entry('finish', at(22, 18))).toMatchObject({
    status: 'due',
    notify: true,
  })
  expect((await entry('start')).notify).toBe(false)
  await ctx.repos.lightTimer.discard(t.sessionId, t.revision)
  await ctx.repos.careEvents.create({
    plantId: p.id,
    eventType: 'grow_light',
    occurredAt: at(22, 13).toISOString(),
    durationMinutes: 30,
  })
  expect((await entry('finish', at(22, 20))).conflict).toMatch(/기록/)
  expect(await registerDueLights(ctx.repos, at(22, 20))).toBe(0)
})
it('여러 회차 미확인은 팝업 대신 오래된 순서의 목록을 제공한다', async () => {
  const result = await entry('finish', at(27, 22))
  expect(result.notify).toBe(false)
  expect(result.backlog?.map((s) => s.date)).toEqual(
    [22, 23, 24, 25, 26, 27].map((d) => '2026-05-' + d),
  )
  expect(sortCare([result, ...(await read(at(27, 22)))])[0].status).toBe(
    'overdue',
  )
})
it('v4 복원 후 관리 일정은 복원 DB에서 재계산하며 알림 표시 상태를 포함하지 않는다', async () => {
  await answerReminder(
    ctx.repos,
    await entry('water'),
    { type: 'snooze', until: 'threeDays', reason: '합성 상태' },
    () => at(22, 10),
  )
  const prepared = await prepareBackup((await exportBackup(ctx.repos)).blob)
  expect(prepared.formatVersion).toBe(4)
  const original = await read(at(22, 18))
  await ctx.repos.plants.update(p.id, {
    wateringSchedule: undefined,
    lightSchedule: undefined,
  })
  expect(await read()).toEqual([])
  await restoreBackup(ctx.repos, prepared)
  expect(await read(at(22, 18))).toEqual(original)
  expect((await entry('water')).plan?.override?.reason).toBe('합성 상태')
})

it('시작 전에 예정 행을 눌러도 타이머나 완료 기록을 만들지 않으며 늦은 시작 팝업은 종료 회차를 건너뛰지 못한다', async () => {
  const initial = await entry('start', at(22, 8))
  expect(initial.notify).toBe(false)
  const active = await entry('start', at(22, 9))
  await expect(
    answerReminder(ctx.repos, active, { type: 'skipToday' }, () => at(22, 18)),
  ).rejects.toThrow()
  expect((await entry('finish', at(22, 18))).status).toBe('pending')
  expect(await ctx.repos.lightTimer.get()).toBeUndefined()
  expect(await events()).toHaveLength(1)
})
it('시각 수정·중지·기간 중단·재개는 이전 알림을 무효화하고 일정을 다시 계산한다', async () => {
  const previous = await entry('start')
  const updated = { ...p.lightSchedule!, end: '19:00' }
  await ctx.repos.plants.update(p.id, { lightSchedule: updated })
  expect((await entry('start')).id).not.toBe(previous.id)
  await expect(
    answerReminder(ctx.repos, previous, { type: 'skipToday' }, () =>
      at(22, 10),
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' })
  for (const paused of [
    { ...updated, enabled: false },
    { ...updated, pausedThrough: '2026-05-24' },
  ]) {
    await ctx.repos.plants.update(p.id, { lightSchedule: paused })
    expect(await entry('start')).toMatchObject({
      status: 'paused',
      notify: false,
    })
    expect(await entry('finish', at(22, 21))).toBeUndefined()
  }
})
it('수동 기록의 실제 완료는 완료 건수에만 더하고 시작 중복을 억제한다', async () => {
  await ctx.repos.plants.update(p.id, {
    lightSchedule: { ...light(), mode: 'manual' },
  })
  await ctx.repos.careEvents.create({
    plantId: p.id,
    eventType: 'grow_light',
    occurredAt: at(22, 10).toISOString(),
    durationMinutes: 60,
  })
  const rows = (await read(at(22, 12))).filter((i) => i.kind !== 'water')
  expect(rows).toMatchObject([
    { kind: 'finish', status: 'completed', notify: false },
  ])
})
it('한 식물의 완료 등록 실패 시 다른 식물과 기존 회차가 유지된다', async () => {
  const item = await entry('finish', at(22, 18))
  const prev = await ctx.repos.backup.snapshot()
  vi.spyOn(ctx.repos.plants, 'update').mockRejectedValueOnce(new Error('quota'))
  await expect(
    answerReminder(
      ctx.repos,
      item,
      {
        type: 'confirm',
        start: at(22, 9),
        end: at(22, 16),
        minutes: 250,
        date: item.date,
      },
      () => at(22, 18),
    ),
  ).rejects.toThrow()
  expect(await ctx.repos.backup.snapshot()).toEqual(prev)
  expect((await entry('finish', at(22, 18))).id).toBe(item.id)
})

async function view(date: string, now = at(22, 10)) {
  const { plants, histories } = await loadCalendar(ctx.repos)
  return monthPlans(plants, histories, await read(now), date, now).filter(
    (i) => i.plantId === p.id,
  )
}
it('지난 물주기의 직접 주기 변경, 기록 수정·삭제 후 다음 한 건만 계산한다', async () => {
  const [w] = await ctx.repos.careEvents.listByPlant(p.id)
  expect(
    (await view('2026-05-01'))
      .filter((i) => i.kind === 'watering')
      .map((i) => i.date),
  ).toEqual(['2026-05-22'])
  await ctx.repos.careEvents.update(w.id, {
    occurredAt: at(15, 13).toISOString(),
  })
  expect(
    (await view('2026-05-01')).find((i) => i.kind === 'watering'),
  ).toMatchObject({ label: '예정일 지남', date: '2026-05-20' })
  await ctx.repos.plants.update(p.id, {
    wateringSchedule: { ...water, days: 19 },
  })
  expect(
    (await view('2026-06-01')).find((i) => i.kind === 'watering')?.date,
  ).toBe('2026-06-03')
  await ctx.repos.careEvents.delete(w.id)
  expect((await view('2026-06-01')).some((i) => i.kind === 'watering')).toBe(
    false,
  )
})
it('시작일 기준 자정 통과와 연말 요일 변경, 일시 중지, 해제 및 건너뛰기를 구분한다', async () => {
  const base = {
    ...light(),
    from: '2026-12-31',
    start: '22:00',
    end: '06:00',
    weekdays: [4, 5],
  }
  const change = async (part: Partial<LightSchedule>) =>
    ctx.repos.plants.update(p.id, { lightSchedule: { ...base, ...part } })
  await change({})
  const now = new Date(2027, 0, 1, 2)
  const december = await view('2026-12-01', now)
  expect(december).toHaveLength(1)
  expect(december[0].item?.date).toEqual('2026-12-31')
  expect(december[0].detail).toContain('다음 날 06:00')
  const january = () => view('2027-01-01', now)
  expect((await january()).map((i) => i.date)).toEqual([
    '2027-01-01',
    '2027-01-07',
    '2027-01-08',
    '2027-01-14',
    '2027-01-15',
    '2027-01-21',
    '2027-01-22',
    '2027-01-28',
    '2027-01-29',
  ])
  await change({ skipDate: '2027-01-01' })
  expect((await january())[0].label).toBe('건너뛰기')
  await change({ pausedThrough: '2027-01-07', from: '2027-01-08' })
  expect((await january()).filter((i) => i.label === '일시 중지')).toHaveLength(
    2,
  )
  await change({ weekdays: [5], start: '21:00', from: '2027-01-01' })
  const resumed = await january()
  expect(resumed).toHaveLength(5)
  expect(resumed[0].detail).toContain('21:00')
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toHaveLength(1)
})
it('자동 등록 완료 후 실제 기록만 남기고 확인되지 않은 미래 일정은 중복 저장하지 않는다', async () => {
  await ctx.repos.plants.update(p.id, {
    lightSchedule: { ...light(), mode: 'auto' },
  })
  const now = at(22, 18)
  await registerDueLights(ctx.repos, now)
  const { records } = await loadCalendar(ctx.repos)
  expect(records.filter((r) => r.source?.source === 'auto')).toHaveLength(1)
  const plans = await view('2026-05-22', now)
  expect(
    plans.find((i) => i.date === '2026-05-22' && i.kind === 'grow_light'),
  ).toBeUndefined()
  expect(plans.filter((i) => i.kind === 'grow_light')).toHaveLength(9)
})

it('미루기·건너뛰기 시 다음 확인일만 옮기고 이전 실제 기록을 변경하지 않는다', async () => {
  const now = at(22, 12)
  const before = await ctx.repos.careEvents.listByPlant(p.id)
  await answerReminder(
    ctx.repos,
    await entry('water', now),
    { type: 'snooze', until: 'threeDays' },
    () => now,
  )
  const due = async (time: Date) =>
    (await view('2026-05-01', time)).filter((r) => r.kind === 'watering')
  expect(await due(now)).toMatchObject([
    {
      date: '2026-05-25',
      label: '미루기 · 예정',
      item: { notify: false, status: 'snoozed' },
    },
  ])
  const postponed = (await due(at(25, 10)))[0]
  await answerReminder(ctx.repos, postponed.item!, { type: 'skip' }, () =>
    at(25, 10),
  )
  expect((await due(at(25, 10)))[0].date).toEqual('2026-05-30')
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toEqual(before)
})
it('추천 간격이 충분할 때만 다음 확인일 하나를 보여 주고 새로운 이력으로 주기를 바꾼다', async () => {
  await ctx.repos.plants.update(p.id, {
    wateringSchedule: { mode: 'recommended', time: '09:00' },
  })
  const next = async () =>
    (await view('2026-05-01')).filter((r) => r.kind === 'watering')
  expect(await next()).toHaveLength(0)
  for (const day of [9, 13])
    await ctx.repos.careEvents.create({
      plantId: p.id,
      eventType: 'watering',
      occurredAt: at(day, 9).toISOString(),
    })
  expect(await next()).toMatchObject([
    { date: '2026-05-21', detail: expect.stringContaining('추천') },
  ])
  await ctx.repos.careEvents.create({
    plantId: p.id,
    eventType: 'watering',
    occurredAt: at(21, 9).toISOString(),
  })
  expect(await next()).toMatchObject([{ date: '2026-05-25' }])
})

it('타이머와 충돌한 자동 회차는 확인을 요청하고 실제 사용 기록은 자동으로 쓰지 않는다', async () => {
  await ctx.repos.plants.update(p.id, {
    lightSchedule: { ...light(), mode: 'auto' },
  })
  const now = at(22, 18)
  await ctx.repos.lightTimer.start(p.id)
  await registerDueLights(ctx.repos, now)
  const row = (await view('2026-05-22', now)).find(
    (v) => v.kind === 'grow_light',
  )
  expect(row?.label).toMatch(/확인 필요.*타이머/)
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toHaveLength(1)
  expect((await ctx.repos.lightTimer.get())?.plantId).toBe(p.id)
})
it('직접 기록과 시간대가 겹치면 수동 반복 일정을 한 번 더 표시하지 않는다', async () => {
  await ctx.repos.plants.update(p.id, {
    lightSchedule: { ...light(), mode: 'manual' },
  })
  await ctx.repos.careEvents.create({
    plantId: p.id,
    eventType: 'grow_light',
    occurredAt: at(22, 11).toISOString(),
    durationMinutes: 90,
  })
  const now = at(22, 12)
  const plans = await view('2026-05-22', now)
  expect(
    plans.some((x) => x.kind === 'grow_light' && x.date === '2026-05-22'),
  ).toBe(false)
  expect(
    plans.some((x) => x.kind === 'grow_light' && x.date === '2026-05-23'),
  ).toBe(true)
})
it('자정 이후에도 전날의 완료 대기와 오늘의 다음 시작을 다른 회차로 유지한다', async () => {
  await ctx.repos.plants.update(p.id, {
    lightSchedule: { ...light(), start: '23:00', end: '01:00' },
  })
  const slots = (await view('2026-05-23', at(23, 2))).filter(
    (i) => i.kind === 'grow_light',
  )
  expect(slots.find((i) => i.date === '2026-05-22')?.item?.kind).toBe('finish')
  expect(slots.find((i) => i.date === '2026-05-23')?.item?.kind).toBe('start')
  expect(slots.find((i) => i.date === '2026-05-22')?.label).toContain('대기')
})
