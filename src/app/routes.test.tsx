import { act, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  fixtureIds,
  renderApp,
  seedPlants,
  testDatabase,
} from '../test/render-app'
let context: ReturnType<typeof testDatabase>
beforeEach(async () => {
  context = testDatabase()
  await seedPlants(context.repos)
})
afterEach(async () => context.db.delete())
describe('기본 라우팅', () => {
  it.each([
    ['/', '나의 작은 정원'],
    ['/plants/new', '새로운 초록 친구'],
    [`/plants/${fixtureIds[0]}`, '괴마옥'],
    [`/plants/${fixtureIds[0]}/compare`, '성장 비교'],
    ['/plants/plant-1', '식물을 찾을 수 없습니다'],
    [`/plants/${fixtureIds[0]}/diary/new`, '일기 작성'],
    ['/records', '나의 기록'],
    ['/unknown', '페이지를 찾을 수 없습니다'],
  ])('%s 경로에 맞는 화면을 표시한다', async (path, title) => {
    renderApp(context.repos, path)
    expect(
      await screen.findByRole('heading', { level: 1, name: title }),
    ).toBeInTheDocument()
  })
  it('홈과 기록을 오갈 때 상단 요소를 재사용하고 테마를 복원한다', async () => {
    const meta = document.createElement('meta')
    meta.name = 'theme-color'
    meta.content = '#EBD4B7'
    document.head.append(meta)
    const root = document.documentElement
    // jsdom does not evaluate standalone media queries or the compiled CSS.
    root.style.setProperty('--pwa-top', '#f9ead7')
    try {
      const user = userEvent.setup()
      const { container, unmount } = renderApp(context.repos)
      const selector = '.pwa-scroll-edge'
      const edge = container.querySelector(selector)
      expect(edge).toHaveAttribute('aria-hidden', 'true')
      expect(meta.content).toBe('#EBD4B7')
      for (const name of ['기록 목록', '홈', '기록 목록']) {
        await user.click(screen.getByRole('link', { name }))
        expect(meta.content).toBe(name === '홈' ? '#EBD4B7' : '#f9ead7')
        expect(container.querySelectorAll(selector)).toHaveLength(1)
        expect(container.querySelector(selector)).toBe(edge)
      }
      unmount()
      expect(meta.content).toBe('#EBD4B7')
    } finally {
      root.style.removeProperty('--pwa-top')
      meta.remove()
    }
  })
  it('저장소 버전 변경 경고가 나타나도 작성 중인 입력은 유지한다', async () => {
    const user = userEvent.setup()
    renderApp(context.repos, '/plants/new')
    const name = await screen.findByLabelText(/식물 이름/)
    await user.type(name, '합성 입력')
    act(() => window.dispatchEvent(new Event('leafory-db-versionchange')))
    expect(screen.getByRole('alert')).toHaveTextContent('저장소 버전이 변경')
    expect(name).toHaveValue('합성 입력')
  })
  it('탐색 링크로 기록 목록과 홈 사이를 이동한다', async () => {
    const user = userEvent.setup()
    renderApp(context.repos)
    await screen.findByRole('heading', { name: '나의 작은 정원' })
    await user.click(screen.getByRole('link', { name: '기록 목록' }))
    expect(
      await screen.findByRole('heading', { name: '나의 기록' }),
    ).toBeInTheDocument()
    await user.click(screen.getByRole('link', { name: '홈' }))
    expect(
      await screen.findByRole('heading', { name: '나의 작은 정원' }),
    ).toBeInTheDocument()
  })
})
