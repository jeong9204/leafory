import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PwaStatus } from './PwaStatus'
let container: EventTarget & {
  register: ReturnType<typeof vi.fn>
  ready: Promise<unknown>
  controller: object
}
let postMessage: ReturnType<typeof vi.fn>
beforeEach(() => {
  vi.stubEnv('PROD', true)
  vi.stubGlobal('isSecureContext', true)
  postMessage = vi.fn()
  const registration = Object.assign(new EventTarget(), {
    waiting: { postMessage },
    installing: null,
    update: vi.fn().mockResolvedValue(undefined),
  })
  container = Object.assign(new EventTarget(), {
    controller: {},
    register: vi.fn().mockResolvedValue(registration),
    ready: Promise.resolve(registration),
  })
  Object.defineProperty(navigator, 'serviceWorker', {
    value: container,
    configurable: true,
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  Reflect.deleteProperty(navigator, 'serviceWorker')
})
describe('PWA 연결 및 안전한 업데이트 안내', () => {
  it('작성 화면에서는 업데이트 적용을 막아 작성 중인 내용을 보호한다', async () => {
    render(<PwaStatus canUpdate={false} />)
    expect(
      await screen.findByRole('button', { name: '업데이트 적용' }),
    ).toBeDisabled()
    expect(screen.getByText(/작성 내용을 저장/)).toBeInTheDocument()
    expect(postMessage).not.toHaveBeenCalled()
  })
  it('사용자가 요청할 때만 활성화를 요청하고 여러 창 안내 후 다시 시도할 수 있다', async () => {
    const user = userEvent.setup()
    render(<PwaStatus canUpdate />)
    await user.click(
      await screen.findByRole('button', { name: '업데이트 적용' }),
    )
    expect(postMessage).toHaveBeenCalledWith({ type: 'ACTIVATE_UPDATE' })
    act(() => {
      container.dispatchEvent(
        new MessageEvent('message', { data: { type: 'UPDATE_BLOCKED' } }),
      )
    })
    expect(screen.getByRole('alert')).toHaveTextContent('다른 Leafory 창')
    expect(screen.getByRole('button', { name: '업데이트 적용' })).toBeEnabled()
  })
  it('오프라인에서는 로컬 기능과 외부 출처·업데이트 제한을 안내한다', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    render(<PwaStatus canUpdate />)
    await waitFor(() =>
      expect(screen.getByRole('status')).toHaveTextContent(
        '필요한 앱 파일이 저장돼 있으면',
      ),
    )
    expect(screen.getByRole('status')).toHaveTextContent(
      '외부 출처와 업데이트는 연결 후',
    )
  })
})

describe('앱 정보와 수동 업데이트 확인', () => {
  it('수동 확인은 서비스 워커 update를 호출하고 확인 시각을 표시한다', async () => {
    const user = userEvent.setup()
    const reg = (await container.ready) as { update: ReturnType<typeof vi.fn> }
    render(<PwaStatus canUpdate showInfo />)
    await waitFor(() => expect(reg.update).toHaveBeenCalled())
    const count = reg.update.mock.calls.length
    await user.click(screen.getByRole('button', { name: '업데이트 확인' }))
    await waitFor(() => expect(reg.update.mock.calls.length).toBe(count + 1))
    expect(screen.getByText(/마지막 확인:/)).not.toHaveTextContent(
      '아직 확인하지 않았어요',
    )
  })
  it('확인 실패를 최신 상태로 표시하지 않고 재시도한다', async () => {
    const user = userEvent.setup()
    const reg = (await container.ready) as { update: ReturnType<typeof vi.fn> }
    reg.update.mockRejectedValue(new Error('network'))
    render(<PwaStatus canUpdate showInfo />)
    expect(
      await screen.findByText('업데이트 확인에 실패했어요.'),
    ).toBeInTheDocument()
    expect(screen.queryByText('최신 버전이에요.')).not.toBeInTheDocument()
    reg.update.mockResolvedValue(undefined)
    await user.click(screen.getByRole('button', { name: '업데이트 확인' }))
    await waitFor(() =>
      expect(screen.getByText('새로운 버전이 있어요.')).toBeInTheDocument(),
    )
  })
  it('진행 중인 작업이 있을 때 활성화 요청을 보내지 않는다', async () => {
    const user = userEvent.setup()
    render(
      <>
        <div aria-busy="true">저장 중</div>
        <PwaStatus canUpdate />
      </>,
    )
    await user.click(
      await screen.findByRole('button', { name: '업데이트 적용' }),
    )
    expect(postMessage).not.toHaveBeenCalled()
    expect(screen.getByRole('alert')).toHaveTextContent('작업을 마친 뒤')
  })
  it('나중에를 선택하면 기존 안내를 숨기고 설정에서는 다시 표시한다', async () => {
    const user = userEvent.setup()
    const view = render(<PwaStatus canUpdate />)
    await user.click(
      await screen.findByRole('button', { name: '나중에 할게요' }),
    )
    expect(
      screen.queryByRole('button', { name: '업데이트 적용' }),
    ).not.toBeInTheDocument()
    view.rerender(<PwaStatus canUpdate showInfo />)
    expect(
      screen.getByRole('button', { name: '업데이트 적용' }),
    ).toBeInTheDocument()
  })
})

it('네이티브 환경에서는 웹 서비스 워커를 등록하지 않는다', () => {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true })
  render(<PwaStatus canUpdate showInfo />)
  expect(
    screen.getByText('업데이트 확인을 지원하지 않는 환경이에요.'),
  ).toBeInTheDocument()
  expect(container.register).not.toHaveBeenCalled()
})
