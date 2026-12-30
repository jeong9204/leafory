import { act, render, screen, waitFor, within } from '@testing-library/react'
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
      await screen.findByRole('button', { name: '지금 업데이트' }),
    ).toBeDisabled()
    expect(screen.getByText(/작성 내용을 저장/)).toBeInTheDocument()
    expect(postMessage).not.toHaveBeenCalled()
  })
  it('사용자가 요청할 때만 활성화를 요청하고 여러 창 안내 후 다시 시도할 수 있다', async () => {
    const user = userEvent.setup()
    render(<PwaStatus canUpdate />)
    await user.click(
      await screen.findByRole('button', { name: '지금 업데이트' }),
    )
    expect(postMessage).toHaveBeenCalledWith({ type: 'ACTIVATE_UPDATE' })
    for (const name of [
      '업데이트 중…',
      '나중에 할게요',
      '업데이트 안내 닫기',
    ]) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
    }
    act(() => {
      container.dispatchEvent(
        new MessageEvent('message', { data: { type: 'UPDATE_BLOCKED' } }),
      )
    })
    expect(screen.getByRole('alert')).toHaveTextContent('다른 Leafory 창')
    expect(screen.getByRole('button', { name: '지금 업데이트' })).toBeEnabled()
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
  it('기본으로 접혀 있고 짧은 SHA만 표시하며 요청 시 전체 정보를 복사한다', async () => {
    const user = userEvent.setup()
    const copy = vi.spyOn(navigator.clipboard, 'writeText')
    render(<PwaStatus canUpdate showInfo />)
    await screen.findByRole('button', { name: '업데이트 적용' })
    const summary = screen.getByText('빌드 정보 보기')
    const details = summary.closest('details')!
    expect(details).not.toHaveAttribute('open')
    expect(screen.getByText(`v${__APP_VERSION__}`)).toBeVisible()
    await user.click(summary)
    expect(details).toHaveAttribute('open')
    expect(screen.getByText(__COMMIT_SHA__.slice(0, 7))).toBeVisible()
    const localBuildTime = new Intl.DateTimeFormat('ko-KR', {
      dateStyle: 'long',
      timeStyle: 'short',
    }).format(new Date(__BUILD_TIME__))
    expect(within(details).getByText(localBuildTime)).toHaveAttribute(
      'datetime',
      __BUILD_TIME__,
    )
    await user.click(
      screen.getByRole('button', { name: '전체 빌드 정보 복사' }),
    )
    expect(copy).toHaveBeenCalledWith(
      [
        `Leafory v${__APP_VERSION__}`,
        `빌드 ID: ${__BUILD_ID__}`,
        `커밋: ${__COMMIT_SHA__}`,
        `빌드 시각: ${__BUILD_TIME__}`,
      ].join('\n'),
    )
    expect(await screen.findByText('빌드 정보를 복사했어요.')).toBeVisible()
  })
  it('클립보드가 막히면 전체 정보를 선택해서 복사할 수 있다', async () => {
    const user = userEvent.setup()
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValueOnce(
      new Error('denied'),
    )
    render(<PwaStatus canUpdate showInfo />)
    await screen.findByRole('button', { name: '업데이트 적용' })
    await user.click(screen.getByText('빌드 정보 보기'))
    await user.click(
      screen.getByRole('button', { name: '전체 빌드 정보 복사' }),
    )
    const fallback = await screen.findByRole('textbox', {
      name: '전체 빌드 정보',
    })
    expect(fallback).toHaveAttribute('readonly')
    expect((fallback as HTMLTextAreaElement).value).toContain(__BUILD_ID__)
  })
  it('진행 중인 작업이 감지되면 앱 새로고침을 보류한다', async () => {
    const user = userEvent.setup()
    render(
      <>
        <div aria-busy="true">저장 중</div>
        <PwaStatus canUpdate showInfo />
      </>,
    )
    await user.click(await screen.findByRole('button', { name: '앱 새로고침' }))
    expect(screen.getByRole('alert')).toHaveTextContent(
      '진행 중인 작업을 마친 뒤',
    )
  })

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
  it('설치 재시도 성공 시 이전 준비 실패 안내를 지운다', async () => {
    const registration = (await container.ready) as EventTarget & {
      waiting: object | null
      installing: (EventTarget & { state: string }) | null
    }
    registration.waiting = null
    render(<PwaStatus canUpdate showInfo />)
    await screen.findByText('최신 버전이에요.')
    function install(state: 'redundant' | 'installed') {
      const worker = Object.assign(new EventTarget(), {
        postMessage,
        state: 'installing',
      })
      registration.installing = worker
      registration.dispatchEvent(new Event('updatefound'))
      worker.state = state
      worker.dispatchEvent(new Event('statechange'))
    }
    act(() => install('redundant'))
    expect(screen.getByRole('alert')).toHaveTextContent('준비하지 못했어요')
    act(() => install('installed'))
    expect(screen.getByText('새로운 버전이 있어요.')).toBeVisible()
    expect(screen.getByRole('button', { name: '업데이트 적용' })).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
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
      await screen.findByRole('button', { name: '지금 업데이트' }),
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
      screen.queryByRole('button', { name: '지금 업데이트' }),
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

it('모달은 현재 버전만 확실하면 현재 버전만 표시하며 닫기로 적용을 취소한다', async () => {
  const user = userEvent.setup()
  render(<PwaStatus canUpdate />)
  const dlg = await screen.findByRole('dialog', {
    name: '새로운 Leafory가 준비됐어요!',
  })
  const ui = within(dlg)
  expect(ui.getByText('더 편리해진 나의 작은 정원을 만나보세요.')).toBeVisible()
  expect(ui.getByText('현재 버전 v' + __APP_VERSION__)).toBeVisible()
  expect(dlg.textContent?.match(/v[0-9]+[.][0-9]+[.][0-9]+/g)).toEqual([
    'v' + __APP_VERSION__,
  ])
  const close = ui.getByRole('button', { name: '업데이트 안내 닫기' })
  expect(close).toHaveFocus()
  await user.click(close)
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(document.querySelector('[data-update-prompt]')).toBeNull()
  expect(postMessage).not.toHaveBeenCalled()
})
it('앞선 관리 알림이 닫히길 기다리고 Esc가 적용 요청을 보내지 않는다', async () => {
  const busy = document.createElement('dialog')
  document.body.append(busy)
  busy.showModal()
  try {
    render(<PwaStatus canUpdate />)
    await waitFor(() =>
      expect(document.querySelector('[data-update-prompt]')).not.toBeNull(),
    )
    expect(screen.queryByRole('dialog', { name: /Leafory/ })).toBeNull()
    busy.close()
    const d = await screen.findByRole('dialog', { name: /Leafory/ })
    act(() => {
      d.dispatchEvent(new Event('cancel', { cancelable: true }))
    })
    expect(screen.queryByRole('dialog', { name: /Leafory/ })).toBeNull()
    expect(postMessage).not.toHaveBeenCalled()
  } finally {
    busy.remove()
  }
})
