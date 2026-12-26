import { screen, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, it, expect } from 'vitest'
import { testDatabase, renderApp } from '../../test/render-app'
import { localDateKey } from '../../domain/calendar'
import { shiftDate } from '../../domain/watering'
import { repeats } from '../../domain/light-schedule'
let ctx: ReturnType<typeof testDatabase>
beforeEach(() => {
  ctx = testDatabase()
})
afterEach(async () => {
  await ctx.db.delete()
})
async function openDetail(due = false) {
  const plant = await ctx.repos.plants.create({
    name: '테스트 식물',
    status: 'healthy',
    lightSchedule: due
      ? {
          id: crypto.randomUUID(),
          name: '합성 주말등',
          enabled: true,
          start: '20:00',
          end: '22:00',
          from: shiftDate(localDateKey(), -2),
          mode: 'confirm',
          weekdays: repeats.daily,
        }
      : undefined,
  })
  await ctx.repos.lightPresets.create({
    plantId: plant.id,
    name: '아침 식물등',
    durationMinutes: 480,
  })
  renderApp(ctx.repos, '/plants/' + plant.id)
  const section = within(
    await screen.findByRole('region', { name: '식물등 반복 일정' }),
  )
  const user = userEvent.setup()
  const click = async (name: string) =>
    user.click(await section.findByRole('button', { name }))
  return { section, click, user, plant }
}
it('기본 확인 방식과 즐겨찾기 불러오기, 요일 설정, 삭제', async () => {
  const { section, click, user, plant } = await openDetail()
  await click('일정 추가')
  expect(section.getByLabelText('기록 방식')).toHaveValue('confirm')
  fireEvent.change(section.getByLabelText('시작 시각'), {
    target: { value: '21:00' },
  })
  await user.selectOptions(
    await section.findByLabelText('즐겨찾기 불러오기'),
    section.getByRole('option', { name: /아침 식물등/ }),
  )
  expect(section.getByLabelText('종료 시각')).toHaveValue('05:00')
  await user.selectOptions(
    section.getByLabelText('반복', { exact: true }),
    '평일',
  )
  await click('토')
  await click('일정 저장')
  await section.findByText('아침 식물등')
  expect(
    (await ctx.repos.plants.getById(plant.id))!.lightSchedule?.weekdays,
  ).toEqual([1, 2, 3, 4, 5, 6])
  await click('일정 삭제')
  await click('반복 일정 삭제')
  await section.findByRole('button', { name: '일정 추가' })
  expect(await ctx.repos.lightPresets.listByPlant(plant.id)).toHaveLength(1)
})
it('완료 확인 시분을 수정하고 관리 이력에 저장한다', async () => {
  const { section, click, plant } = await openDetail(true)
  await click('완료 확인')
  fireEvent.change(section.getByLabelText('사용 시간(분)'), {
    target: { value: '70' },
  })
  await click('완료 기록 저장')
  await section.findByText('사용 기록을 저장했어요.')
  expect(await ctx.repos.careEvents.listByPlant(plant.id)).toMatchObject([
    { durationMinutes: 70, lightOccurrence: { source: 'confirm' } },
  ])
})

it('앱 시작과 포커스 복귀 때 자동 등록을 실행하고 중복 회차를 만들지 않는다', async () => {
  const today = localDateKey()
  const yesterday = shiftDate(today, -1)
  const p = await ctx.repos.plants.create({
    name: '합성 자동등',
    status: 'healthy',
    lightSchedule: {
      id: crypto.randomUUID(),
      name: '합성 일정',
      enabled: true,
      start: '10:00',
      end: '12:00',
      mode: 'auto',
      weekdays: [new Date(yesterday + 'T12:00:00').getDay()],
      from: yesterday,
    },
  })
  renderApp(ctx.repos, '/plants/' + p.id)
  await screen.findByRole('heading', { name: '식물등 120분 · 자동 등록' })
  fireEvent.focus(window)
  fireEvent(document, new Event('visibilitychange'))
  const events = await ctx.repos.careEvents.listByPlant(p.id)
  expect(events).toHaveLength(1)
  expect(events[0].lightOccurrence?.date).toBe(yesterday)
})
