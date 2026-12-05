import { afterEach, beforeEach, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderApp, testDatabase } from '../../test/render-app'
let context: ReturnType<typeof testDatabase>
beforeEach(() => {
  context = testDatabase()
})
afterEach(async () => context.db.delete())
it('즐겨찾기 선택만으로 저장하지 않고 완료 확인 후 기록한다', async () => {
  const user = userEvent.setup()
  const plant = await context.repos.plants.create({
    name: '합성 식물',
    status: 'healthy',
  })
  renderApp(context.repos, `/plants/${plant.id}`)
  await user.click(
    await screen.findByRole('button', { name: '자주 쓰는 설정 추가' }),
  )
  await user.type(screen.getByLabelText('즐겨찾기 이름'), '매일')
  await user.click(screen.getByRole('button', { name: '설정 저장' }))
  const preset = await screen.findByRole('button', { name: '매일 · 8시간 0분' })
  await user.click(preset)
  expect(await context.repos.careEvents.listByPlant(plant.id)).toHaveLength(0)
  expect(screen.getByRole('button', { name: '즐겨찾기로 등록' })).toBeDisabled()
  await user.click(
    screen.getByLabelText('선택한 날짜에 식물등 사용을 마쳤어요.'),
  )
  await user.click(screen.getByRole('button', { name: '즐겨찾기로 등록' }))
  await screen.findByText('식물등 기록을 저장했어요.')
  await waitFor(async () =>
    expect(await context.repos.careEvents.listByPlant(plant.id)).toMatchObject([
      { durationMinutes: 480 },
    ]),
  )
  expect(await context.repos.lightPresets.listByPlant(plant.id)).toMatchObject([
    { name: '매일', durationMinutes: 480 },
  ])
})
it('기존 기록이 없어도 빈 즐겨찾기 이름의 오류를 보여 준다', async () => {
  const user = userEvent.setup()
  const plant = await context.repos.plants.create({
    name: '빈 식물',
    status: 'healthy',
  })
  renderApp(context.repos, `/plants/${plant.id}`)
  await user.click(
    await screen.findByRole('button', { name: '자주 쓰는 설정 추가' }),
  )
  await user.click(screen.getByRole('button', { name: '설정 저장' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    '이름과 1분 이상의 사용 시간',
  )
})
