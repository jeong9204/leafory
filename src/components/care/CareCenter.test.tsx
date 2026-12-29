import { screen, within, fireEvent, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { testDatabase, renderApp } from '../../test/render-app'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { shiftDate } from '../../domain/watering'
import { localDateKey } from '../../domain/calendar'
import { repeats } from '../../domain/light-schedule'
import {
  settingsKey,
  historyKey,
  readOptions,
  saveOptions,
  defaults,
  takeNewReminders,
} from '../../app/care-preferences'
import { loadCareList } from '../../app/care-reminder-service'
import {
  restoreBackup,
  exportBackup,
  prepareBackup,
} from '../../app/backup-service'
import type { LightSchedule } from '../../domain/models'

let ctx: ReturnType<typeof testDatabase>
let user: ReturnType<typeof userEvent.setup>
let today: string
let now: Date
beforeEach(() => {
  ctx = testDatabase()
  now = new Date(2026, 6, 11, 12, 30)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(now)
  today = localDateKey(now)
  user = userEvent.setup()
  localStorage.removeItem(settingsKey)
  localStorage.removeItem(historyKey)
})
afterEach(async () => {
  vi.restoreAllMocks()
  vi.useRealTimers()
  localStorage.removeItem(settingsKey)
  localStorage.removeItem(historyKey)
  await ctx.db.delete()
})
async function water(name = '합성 바질', time = '09:00') {
  const p = await ctx.repos.plants.create({
    name,
    status: 'healthy',
    wateringSchedule: { mode: 'manual', days: 4, time },
  })
  await ctx.repos.careEvents.create({
    plantId: p.id,
    eventType: 'watering',
    occurredAt: new Date(shiftDate(today, -4) + 'T07:00:00').toISOString(),
  })
  return p
}
async function lamp(mode: LightSchedule['mode'] = 'confirm') {
  return ctx.repos.plants.create({
    name: '합성 라임',
    status: 'healthy',
    lightSchedule: {
      id: crypto.randomUUID(),
      name: '테스트 램프',
      enabled: true,
      start: '08:00',
      end: '11:00',
      weekdays: repeats.daily,
      mode,
      from: today,
    },
  })
}
const modal = async () =>
  within(await screen.findByRole('dialog', { name: /합성|확인할 관리/ }))
const click = async (name: string) =>
  user.click(await screen.findByRole('button', { name }))
const list = async () =>
  within(await screen.findByRole('region', { name: '오늘의 식물 관리' }))
async function settled() {
  const region = await list()
  await region.findAllByText(/남은 관리|미룬 일정|오늘 완료|오늘은 확인할 일정/)
  return region
}

it('단일 관리 창은 흙을 안내하고 닫은 뒤 재실행해도 홈에서 다시 열 수 있다', async () => {
  const p = await water()
  const first = renderApp(ctx.repos)
  const detail = await modal()
  expect(detail.getByText(/4일 전/)).toBeInTheDocument()
  expect(detail.getByText(/직접 설정/)).toBeInTheDocument()
  await click('관리 알림 닫기')
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toHaveLength(1)
  first.unmount()
  renderApp(ctx.repos)
  const home = await settled()
  await user.click(await home.findByRole('button', { name: /합성 바질/ }))
  await click('물주기 완료')
  await click('물주기 기록 저장')
  await home.findByText(/오늘 완료 1건/)
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toHaveLength(2)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})
it('복수 회차는 요약에서 선택하며 사유와 확인 시각을 함께 저장한다', async () => {
  const plant = await water()
  await lamp()
  renderApp(ctx.repos)
  const summary = await modal()
  await user.click(summary.getByRole('button', { name: /합성 바질/ }))
  const detail = await modal()
  await user.selectOptions(detail.getByRole('combobox'), '기타 직접 입력')
  await user.type(detail.getByRole('textbox'), '합성 사유')
  await click('3일 뒤 다시 알려줘')
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  )
  const saved = (await ctx.repos.plants.getById(plant.id))!.wateringSchedule
  expect(saved).toMatchObject({
    time: '09:00',
    exception: { reason: '합성 사유', date: shiftDate(today, 3) },
  })
  expect(await ctx.repos.careEvents.listByPlant(plant.id)).toHaveLength(1)
  await (await settled()).findByText(/미룬 일정/)
})
it('기록 저장 실패 후 재시도와 취소를 구분한다', async () => {
  await water()
  vi.spyOn(ctx.repos.careEvents, 'create').mockRejectedValueOnce(
    new Error('disk'),
  )
  renderApp(ctx.repos)
  await modal()
  await click('물주기 완료')
  await click('물주기 기록 저장')
  expect(await screen.findByRole('alert')).toHaveTextContent('다시 시도')
  await click('물주기 기록 저장')
  await (await list()).findByText(/오늘 완료 1건/)
})
it('식물등 종료 팝업은 확인 전 기록하지 않고 실제 시간을 수정한다', async () => {
  const p = await lamp()
  renderApp(ctx.repos)
  await modal()
  await click('사용 완료 기록하기')
  fireEvent.change(screen.getByLabelText('사용 시간(분)'), {
    target: { value: '130' },
  })
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toHaveLength(0)
  await click('완료 기록 저장')
  await (await list()).findByText(/오늘 완료 1건/)
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toMatchObject([
    { durationMinutes: 130, lightOccurrence: { source: 'confirm' } },
  ])
})
it('시작 팝업은 실제 작동을 시작하지 않고 오늘만 건너뛴다', async () => {
  const p = await lamp('manual')
  await ctx.repos.plants.update(p.id, {
    lightSchedule: { ...p.lightSchedule!, end: '19:00' },
  })
  renderApp(ctx.repos)
  await modal()
  expect(await ctx.repos.lightTimer.get()).toBeUndefined()
  await click('이번 시작 일정 건너뛰기')
  await (await list()).findByText(/미룬 일정/)
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toHaveLength(0)
  expect((await ctx.repos.plants.getById(p.id))?.lightSchedule?.skipDate).toBe(
    today,
  )
})
it('홈 비활성·물주기 끄기에도 식물등 설정은 별도로 적용된다', async () => {
  await water()
  await lamp()
  const app = renderApp(ctx.repos, '/settings')
  const pref = within(
    await screen.findByRole('region', { name: '관리 알림 설정' }),
  )
  await user.click(pref.getByRole('switch', { name: /물주기/ }))
  await user.click(pref.getByRole('switch', { name: /홈/ }))
  expect(readOptions()).toEqual({ water: false, light: true, home: false })
  app.unmount()
  renderApp(ctx.repos)
  const dialog = await modal()
  expect(dialog.getByRole('heading')).toHaveTextContent(/합성 라임/)
  expect(
    screen.queryByRole('region', { name: '오늘의 식물 관리' }),
  ).not.toBeInTheDocument()
  expect(await ctx.repos.plants.listScheduled()).toHaveLength(2)
})
it('희망 시각 도달과 포커스 복귀 시 다시 계산하고 같은 회차는 반복하지 않는다', async () => {
  await water('합성 바질', '12:31')
  renderApp(ctx.repos)
  const home = await settled()
  await home.findByText('오늘 예정')
  expect(screen.queryByRole('dialog')).toBeNull()
  vi.setSystemTime(new Date(2026, 6, 11, 12, 31))
  fireEvent.focus(window)
  await modal()
  await click('관리 알림 닫기')
  fireEvent.focus(window)
  fireEvent(document, new Event('visibilitychange'))
  await home.findByText('확인 필요')
  expect(screen.queryByRole('dialog')).toBeNull()
})
it('화면을 막는 작업이 끝나기 전에는 이력을 소모하지 않고, 해제하면 한 번만 표시한다', async () => {
  await water()
  const guard = document.createElement('div')
  document.body.append(guard)
  try {
    guard.setAttribute('data-unsaved', 'true')
    renderApp(ctx.repos)
    await settled()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(localStorage.getItem(historyKey)).toBeNull()
    guard.setAttribute('data-update-prompt', 'true')
    guard.removeAttribute('data-unsaved')
    expect(screen.queryByRole('dialog')).toBeNull()
    guard.remove()
    await modal()
  } finally {
    guard.remove()
  }
})
it('편집·백업 경로에서는 확인을 보류하고 미저장 입력을 유지한다', async () => {
  await water()
  const edit = renderApp(ctx.repos, '/plants/new')
  const field = await screen.findByRole('textbox', { name: /식물 이름/ })
  await user.type(field, '임시 작성')
  fireEvent.focus(window)
  expect(field).toHaveValue('임시 작성')
  expect(localStorage.getItem(historyKey)).toBeNull()
  edit.unmount()
  renderApp(ctx.repos, '/backup')
  await screen.findByRole('button', { name: '백업 파일 만들기' })
  expect(localStorage.getItem(historyKey)).toBeNull()
})
it('기기 설정은 ZIP에 포함되지 않고 복원으로 달라지지 않는다', async () => {
  await water()
  const zip = await prepareBackup((await exportBackup(ctx.repos)).blob)
  saveOptions({ ...defaults, water: false })
  await restoreBackup(ctx.repos, zip)
  expect(readOptions().water).toBe(false)
  expect(zip.formatVersion).toBe(3)
})
it('여러 창에서 같은 회차를 한 번만 표시하고 비활성·삭제 후 기기 이력을 정리한다', async () => {
  const p = await water()
  const all = await loadCareList(ctx.repos)
  expect(takeNewReminders(all, new Set())).toHaveLength(1)
  expect(takeNewReminders(all, new Set())).toHaveLength(0)
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toHaveLength(1)
  await ctx.repos.plants.delete(p.id)
  expect(
    takeNewReminders(await loadCareList(ctx.repos), new Set()),
  ).toHaveLength(0)
  expect(localStorage.getItem(historyKey)).not.toContain(p.id)
})
it('오프라인 상태에서도 기록과 별개로 알림을 표시한다', async () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  await water()
  renderApp(ctx.repos)
  expect((await modal()).getByRole('heading')).toHaveTextContent(/합성 바질/)
})

it('홈 목록만 꺼도 물주기 팝업에서 사유를 생략해 내일로 미룰 수 있다', async () => {
  const p = await water()
  saveOptions({ ...defaults, home: false })
  renderApp(ctx.repos)
  await modal()
  await click('내일 다시 알려줘')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  const plant = await ctx.repos.plants.getById(p.id)
  expect(plant?.wateringSchedule?.exception?.date).toBe(shiftDate(today, 1))
  expect(plant?.wateringSchedule?.exception?.reason).toBeUndefined()
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toHaveLength(1)
})
it('다른 탭에서 완료하면 열려 있는 팝업의 처리 버튼을 잠그고 중복 저장을 막는다', async () => {
  const p = await water()
  renderApp(ctx.repos)
  await modal()
  await click('물주기 완료')
  await ctx.repos.careEvents.create({
    plantId: p.id,
    eventType: 'watering',
    occurredAt: now.toISOString(),
  })
  fireEvent(
    window,
    new StorageEvent('storage', {
      key: 'leafory.care.revision',
      newValue: crypto.randomUUID(),
    }),
  )
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: '물주기 기록 저장' }),
    ).toBeDisabled(),
  )
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toHaveLength(2)
  await click('관리 알림 닫기')
  await (await list()).findByText(/오늘 완료 1건/)
})
it('식물 상세에서 미저장 표시가 없으면 일정 팝업에서 해당 타이머로 이동하고 직접 시작하게 한다', async () => {
  const p = await lamp('manual')
  await ctx.repos.plants.update(p.id, {
    lightSchedule: { ...p.lightSchedule!, end: '19:00' },
  })
  renderApp(ctx.repos, '/plants/' + p.id)
  const dialog = await modal()
  expect(dialog.getByRole('link', { name: '식물등 관리하기' })).toHaveAttribute(
    'href',
    '/plants/' + p.id + '#light-timer',
  )
  expect(await ctx.repos.lightTimer.get()).toBeUndefined()
  await click('관리 알림 닫기')
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toHaveLength(0)
})
it('직접 지정한 날짜와 기타 사유는 확인 희망 시각을 바꾸지 않는다', async () => {
  const p = await water()
  renderApp(ctx.repos)
  const detail = await modal()
  const due = shiftDate(today, 7)
  await user.selectOptions(detail.getByRole('combobox'), '기타 직접 입력')
  await user.type(
    detail.getByRole('textbox', { name: '기타 사유 (선택)' }),
    '합성 외출',
  )
  const dateField = detail.getByLabelText('다시 확인할 날짜')
  expect(dateField.closest('details')).not.toHaveAttribute('open')
  await user.click(detail.getByText('원하는 날짜에 다시 알려줘'))
  expect(dateField.closest('details')).toHaveAttribute('open')
  fireEvent.change(dateField, {
    target: { value: due },
  })
  await click('선택한 날짜로 미루기')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(
    (await ctx.repos.plants.getById(p.id))!.wateringSchedule,
  ).toMatchObject({
    time: '09:00',
    exception: { date: due, reason: '합성 외출' },
  })
})
it('기기 저장소가 차단돼도 같은 화면 세션의 자동 노출은 한 번만 처리된다', async () => {
  await water()
  const entries = await loadCareList(ctx.repos)
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked')
  })
  const session = new Set<string>()
  expect(takeNewReminders(entries, session)).toHaveLength(1)
  expect(takeNewReminders(entries, session)).toHaveLength(0)
  expect(saveOptions(defaults)).toBe(false)
})

it('캘린더에서 노출을 끈 회차도 직접 열어 미루고 실제 기록 없이 날짜 점을 옮긴다', async () => {
  saveOptions({ ...defaults, water: false })
  const plant = await water()
  renderApp(ctx.repos, '/calendar?date=' + today)
  const row = await screen.findByRole('button', { name: /합성 바질 · 물주기/ })
  await user.click(row)
  await modal()
  await click('내일 다시 알려줘')
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await waitFor(() =>
    expect(
      screen.queryByRole('list', { name: '선택 날짜의 관리 일정' }),
    ).toBeNull(),
  )
  expect(await ctx.repos.careEvents.listByPlant(plant.id)).toHaveLength(1)
  expect(
    (await ctx.repos.plants.getById(plant.id))?.wateringSchedule?.exception
      ?.date,
  ).toBe(shiftDate(today, 1))
})
it('캘린더의 종료 확인에서 분을 환산하고 실제 기록만 남긴다', async () => {
  saveOptions({ ...defaults, light: false })
  const p = await lamp()
  renderApp(ctx.repos, '/calendar?date=' + today)
  await user.click(
    await screen.findByRole('button', { name: /합성 라임 · 식물등/ }),
  )
  await modal()
  await click('사용 완료 기록하기')
  fireEvent.change(screen.getByLabelText('사용 시간(분)'), {
    target: { value: '87' },
  })
  expect(screen.getByText('실제 사용 1시간 27분')).toBeInTheDocument()
  await click('완료 기록 저장')
  const records = await screen.findByRole('list', { name: '선택 날짜의 기록' })
  expect(within(records).getByText(/1시간 27분/)).toBeInTheDocument()
  expect(
    screen.queryByRole('list', { name: '선택 날짜의 관리 일정' }),
  ).toBeNull()
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toHaveLength(1)
})

it('오늘 완료 후 다음 회차는 캘린더에만 미리 표시하고 미래 날짜의 완료·미루기를 막는다', async () => {
  const p = await water()
  renderApp(ctx.repos, '/calendar?date=' + today)
  await modal()
  await click('물주기 완료')
  await click('물주기 기록 저장')
  await screen.findByRole('list', { name: '선택 날짜의 기록' })
  expect(
    screen.queryByRole('list', { name: '선택 날짜의 관리 일정' }),
  ).toBeNull()
  const date = shiftDate(today, 4)
  const day = await screen.findByRole('button', {
    name: /7월 15일 .*관리 일정/,
  })
  await user.click(day)
  expect(
    screen.getByRole('heading', { name: /7월 15일/ }).querySelector('time'),
  ).toHaveAttribute('datetime', date)
  await user.click(
    await screen.findByRole('button', { name: /합성 바질 · 물주기/ }),
  )
  await screen.findByRole('dialog')
  expect(screen.queryByText('물주기 완료')).toBeNull()
  expect(screen.queryByText('내일 다시 알려줘')).toBeNull()
  expect(await ctx.repos.careEvents.listByPlant(p.id)).toHaveLength(2)
})

it('빈 홈은 0건 요약과 빈 목록을 생략하고 설정을 유지한다', async () => {
  renderApp(ctx.repos)
  const home = await settled()
  expect(home.getByText('오늘은 확인할 일정이 없어요.')).toBeVisible()
  expect(home.queryByText(/0건/)).toBeNull()
  expect(home.queryByRole('list')).toBeNull()
  expect(home.getByRole('link', { name: '관리 알림 설정' })).toHaveAttribute(
    'href',
    '/settings',
  )
})
it('같은 날 식물등 시간대는 한 번만 표시하고 물주기와 구분한다', async () => {
  saveOptions({ ...defaults, light: false, water: false })
  const p = await lamp()
  await ctx.repos.plants.update(p.id, {
    lightSchedule: { ...p.lightSchedule!, start: '08:30', end: '16:30' },
  })
  await water('합성 바질', '15:00')
  renderApp(ctx.repos)
  const home = await settled()
  expect(home.getByText('남은 관리 2건 · 확인 필요 1건')).toBeVisible()
  expect(home.getByText('식물등 · 08:30 ~ 16:30')).toBeVisible()
  expect(home.queryByText(/2026-07-11|0건|식물등 시작 ·/)).toBeNull()
  expect(home.getByText('물주기 · 15:00')).toBeVisible()
})
it('이전 날짜의 확인 대기는 시작 날짜를 남기고 남은 일정 세 건만 먼저 연다', async () => {
  saveOptions({ ...defaults, light: false, water: false })
  const p = await lamp()
  await ctx.repos.plants.update(p.id, {
    lightSchedule: {
      ...p.lightSchedule!,
      from: shiftDate(today, -1),
      start: '22:30',
      end: '06:00',
    },
  })
  for (let i = 0; i < 3; i++) await water('합성 바질' + i, '19:00')
  renderApp(ctx.repos)
  const region = await settled()
  expect(
    region.getByText(/식물등 · 2026-07-10 · 22:30 ~ 다음 날 06:00/),
  ).toBeVisible()
  expect(region.getByText('남은 관리 5건 · 확인 필요 1건')).toBeVisible()
  expect(
    region
      .getAllByRole('listitem')
      .filter((el) => !el.closest('details:not([open])')),
  ).toHaveLength(3)
  await user.click(region.getByText('남은 관리 2건 더 보기'))
  expect(region.getAllByRole('listitem')).toHaveLength(5)
})
