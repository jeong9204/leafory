import { afterEach, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderApp, testDatabase } from '../../test/render-app'

const context = testDatabase()
afterEach(async () => context.db.delete())
it('완료 확인 후 최근 사용 시간만 저장하고 수동 수정 경로에 전달한다', async () => {
  const user = userEvent.setup()
  const plant = await context.repos.plants.create({
    name: '합성 식물',
    status: 'healthy',
  })
  await context.repos.careEvents.create({
    plantId: plant.id,
    eventType: 'grow_light',
    occurredAt: new Date(Date.now() - 86400000 * 2).toISOString(),
    durationMinutes: 480,
  })
  renderApp(context.repos, `/plants/${plant.id}`)
  expect(await screen.findByText(/사용 시간 8시간 0분/)).toBeInTheDocument()
  const submit = screen.getByRole('button', { name: '최근 기록으로 등록' })
  expect(submit).toBeDisabled()
  await user.click(
    screen.getByLabelText('선택한 날짜에 식물등 사용을 마쳤어요.'),
  )
  await user.click(submit)
  expect(
    await screen.findByText('식물등 기록을 저장했어요.'),
  ).toBeInTheDocument()
  await waitFor(async () =>
    expect(await context.repos.careEvents.listByPlant(plant.id)).toHaveLength(
      2,
    ),
  )
  await user.click(screen.getByRole('link', { name: '시간 수정하기' }))
  expect(await screen.findByLabelText('관리 종류')).toHaveValue('grow_light')
  expect(screen.getByLabelText('사용 시간')).toHaveValue(8)
})
