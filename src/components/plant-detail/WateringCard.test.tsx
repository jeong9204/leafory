import { screen, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { testDatabase, renderApp } from '../../test/render-app'
import { localDateKey } from '../../domain/calendar'
import { shiftDate } from '../../domain/watering'

let ctx: ReturnType<typeof testDatabase>
beforeEach(() => {
  ctx = testDatabase()
})
afterEach(async () => {
  await ctx.db.delete()
})
async function detail(ages: number[]) {
  const plant = await ctx.repos.plants.create({
    name: '합성 식물',
    status: 'healthy',
  })
  const today = localDateKey()
  for (const age of ages)
    await ctx.repos.careEvents.create({
      plantId: plant.id,
      eventType: 'watering',
      occurredAt: new Date(shiftDate(today, -age) + 'T10:00:00').toISOString(),
    })
  renderApp(ctx.repos, '/plants/' + plant.id)
  const ui = within(await screen.findByRole('region', { name: '물주기 일정' }))
  const user = userEvent.setup()
  const click = async (name: string) =>
    user.click(await ui.findByRole('button', { name }))
  return { plant, ui, user, click, today }
}

it('기록이 없으면 직접 설정하고 첫 완료를 확인한 뒤에만 날짜를 표시한다', async () => {
  const { plant, ui, click, today } = await detail([])
  await click('알림 설정')
  expect(ui.getByLabelText('추천 주기 사용')).toBeDisabled()
  expect(ui.getByRole('button', { name: '설정 저장' })).toBeDisabled()
  fireEvent.change(ui.getByLabelText('확인 주기(일)'), {
    target: { value: '7' },
  })
  fireEvent.change(ui.getByLabelText('알림 희망 시각'), {
    target: { value: '13:45' },
  })
  await click('설정 저장')
  await click('물주기 완료')
  expect(await ctx.repos.careEvents.listByPlant(plant.id)).toHaveLength(0)
  await click('물주기 기록 저장')
  expect(await ui.findByText(shiftDate(today, 7))).toBeInTheDocument()
  expect(
    ui.getByRole('button', { name: '오늘 물주기 기록 완료' }),
  ).toBeDisabled()
  expect((await ctx.repos.plants.getById(plant.id))?.wateringSchedule).toEqual({
    mode: 'manual',
    days: 7,
    time: '13:45',
  })
})
it('추천 근거와 연체 상태를 보이고 사유를 선택해 미룬 뒤 해제해도 관리 이력은 보존한다', async () => {
  const { plant, ui, user, click, today } = await detail([21, 16, 11])
  await click('알림 설정')
  expect(ui.getByLabelText('추천 주기 사용')).toBeChecked()
  expect(ui.getByText(/추천 5일/)).toBeInTheDocument()
  await click('설정 저장')
  expect(await ui.findByText(/확인일이 지났어요/)).toBeInTheDocument()
  await click('미루기')
  await user.selectOptions(ui.getByRole('combobox'), '흙이 아직 촉촉해요.')
  await click('내일 다시 알려줘')
  expect(await ui.findByText(shiftDate(today, 1))).toBeInTheDocument()
  expect(ui.getByText(/미룬 일정/)).toBeInTheDocument()
  await click('일정 수정')
  await user.click(ui.getByLabelText('알림 사용 안 함'))
  await click('설정 저장')
  await ui.findByRole('button', { name: '알림 설정' })
  expect(
    (await ctx.repos.plants.getById(plant.id))?.wateringSchedule,
  ).toBeUndefined()
  expect(await ctx.repos.careEvents.listByPlant(plant.id)).toHaveLength(3)
})
