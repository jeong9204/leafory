import { useCallback, useEffect, useRef, useState } from 'react'
import './pwa.css'

type CheckState =
  | 'idle'
  | 'checking'
  | 'current'
  | 'preparing'
  | 'available'
  | 'offline'
  | 'failed'
  | 'unsupported'

const precacheFailure = '업데이트를 준비하지 못했어요. 다시 확인해 주세요.'

const localDateTime = new Intl.DateTimeFormat('ko-KR', {
  dateStyle: 'long',
  timeStyle: 'short',
})

function BuildDetails() {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>(
    'idle',
  )
  const buildTime = new Date(__BUILD_TIME__)
  const buildInfo = [
    `Leafory v${__APP_VERSION__}`,
    `빌드 ID: ${__BUILD_ID__}`,
    `커밋: ${__COMMIT_SHA__}`,
    `빌드 시각: ${__BUILD_TIME__}`,
  ].join('\n')

  async function copy() {
    try {
      await navigator.clipboard.writeText(buildInfo)
      setCopyState('copied')
    } catch {
      setCopyState('failed')
    }
  }

  return (
    <details className="pwa-build-details">
      <summary>빌드 정보 보기</summary>
      <dl>
        <div>
          <dt>커밋</dt>
          <dd>
            <code>{__COMMIT_SHA__.slice(0, 7)}</code>
          </dd>
        </div>
        <div>
          <dt>빌드 시각</dt>
          <dd>
            <time dateTime={__BUILD_TIME__}>
              {localDateTime.format(buildTime)}
            </time>
          </dd>
        </div>
      </dl>
      <button
        type="button"
        className="pwa-info-secondary"
        onClick={() => void copy()}
      >
        전체 빌드 정보 복사
      </button>
      {copyState === 'copied' && <p role="status">빌드 정보를 복사했어요.</p>}
      {copyState === 'failed' && (
        <label className="pwa-copy-fallback">
          자동으로 복사하지 못했어요. 아래 정보를 선택해 복사해 주세요.
          <textarea
            aria-label="전체 빌드 정보"
            readOnly
            rows={4}
            value={buildInfo}
          />
        </label>
      )}
    </details>
  )
}

function supported() {
  const native = Boolean(
    (
      window as Window & { Capacitor?: { isNativePlatform?: () => boolean } }
    ).Capacitor?.isNativePlatform?.(),
  )
  return (
    import.meta.env.PROD &&
    !native &&
    window.isSecureContext &&
    'serviceWorker' in navigator
  )
}

export function PwaStatus({
  canUpdate,
  showInfo = false,
}: {
  canUpdate: boolean
  showInfo?: boolean
}) {
  const [online, setOnline] = useState(() => navigator.onLine)
  const [ready, setReady] = useState(false)
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null)
  const [changed, setChanged] = useState(false)
  const [applying, setApplying] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [status, setStatus] = useState<CheckState>(() =>
    supported() ? 'idle' : 'unsupported',
  )
  const [checkedAt, setCheckedAt] = useState<Date | null>(null)
  const [error, setError] = useState('')
  const registration = useRef<ServiceWorkerRegistration | null>(null)
  const pending = useRef(false)
  const lastCheck = useRef(0)
  const reloadRequested = useRef(false)
  const alive = useRef(true)
  const check = useCallback(async (manual = false) => {
    if (!navigator.onLine) {
      setStatus('offline')
      return
    }
    if (!registration.current) {
      if (manual) setStatus('unsupported')
      return
    }
    if (pending.current || (!manual && Date.now() - lastCheck.current < 60_000))
      return
    pending.current = true
    setStatus('checking')
    try {
      await registration.current.update()
      if (!alive.current) return
      lastCheck.current = Date.now()
      setCheckedAt(new Date())
      setStatus(
        registration.current.waiting
          ? 'available'
          : registration.current.installing
            ? 'preparing'
            : 'current',
      )
      if (registration.current.waiting) setWaiting(registration.current.waiting)
    } catch {
      if (alive.current) setStatus('failed')
    } finally {
      pending.current = false
    }
  }, [])
  useEffect(() => {
    alive.current = true
    const onOnline = () => {
      setOnline(true)
      void check()
    }
    const onOffline = () => {
      setOnline(false)
      setStatus('offline')
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') void check()
    }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)
    if (!supported()) {
      return () => {
        alive.current = false
        window.removeEventListener('online', onOnline)
        window.removeEventListener('offline', onOffline)
        window.removeEventListener('focus', onVisible)
        document.removeEventListener('visibilitychange', onVisible)
      }
    }
    const sw = navigator.serviceWorker
    let hadController = Boolean(sw.controller)
    const onController = () => {
      if (reloadRequested.current) {
        reloadRequested.current = false
        window.location.reload()
        return
      }
      if (hadController) {
        setChanged(true)
        setWaiting(null)
        setStatus('available')
        setDismissed(false)
      }
      hadController = true
    }
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'UPDATE_BLOCKED') {
        reloadRequested.current = false
        setApplying(false)
        setError('다른 Leafory 창을 닫은 뒤 다시 눌러 주세요.')
      }
    }
    const inspect = () => {
      const reg = registration.current
      if (!alive.current || !reg) return
      if (reg.waiting) {
        setWaiting(reg.waiting)
        setStatus('available')
      }
      const worker = reg.installing
      if (worker) {
        setStatus('preparing')
        worker.addEventListener('statechange', () => {
          if (!alive.current) return
          if (worker.state === 'redundant') {
            setStatus('failed')
            setError(precacheFailure)
          }
          if (worker.state === 'installed' && sw.controller) {
            setError((message) => (message === precacheFailure ? '' : message))
            setWaiting(worker)
            setStatus('available')
            setDismissed(false)
          }
        })
      }
    }
    sw.addEventListener('controllerchange', onController)
    sw.addEventListener('message', onMessage)
    void sw
      .register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .then((reg) => {
        if (!alive.current) return
        registration.current = reg
        inspect()
        reg.addEventListener('updatefound', inspect)
        void sw.ready.then(() => {
          if (alive.current) setReady(true)
        })
        void check()
      })
      .catch(() => {
        if (alive.current) setStatus('failed')
      })
    const timer = window.setInterval(() => void check(), 60 * 60 * 1000)
    return () => {
      alive.current = false
      window.clearInterval(timer)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
      registration.current?.removeEventListener('updatefound', inspect)
      sw.removeEventListener('controllerchange', onController)
      sw.removeEventListener('message', onMessage)
    }
  }, [check])
  const safe = () =>
    canUpdate && !document.querySelector('[aria-busy="true"], dialog[open]')
  const apply = () => {
    if (!safe()) {
      setError('작업을 마친 뒤 업데이트해 주세요.')
      return
    }
    setError('')
    setApplying(true)
    if (changed) {
      window.location.reload()
      return
    }
    if (!waiting) {
      setApplying(false)
      setStatus('failed')
      return
    }
    reloadRequested.current = true
    waiting.postMessage({ type: 'ACTIVATE_UPDATE' })
  }
  const labels: Record<CheckState, string> = {
    idle: '아직 확인하지 않았어요.',
    checking: '업데이트 확인 중',
    current: '최신 버전이에요.',
    preparing: '업데이트 준비 중',
    available: '새로운 버전이 있어요.',
    offline: '오프라인 상태예요.',
    failed: '업데이트 확인에 실패했어요.',
    unsupported: '업데이트 확인을 지원하지 않는 환경이에요.',
  }
  const showBanner =
    (!online || ((waiting || changed) && !dismissed) || error) && !showInfo
  if (!showInfo && !showBanner) return null
  return (
    <aside
      data-update-prompt={
        (waiting || changed) && !dismissed ? 'true' : undefined
      }
      className={showInfo ? 'pwa-status pwa-app-info' : 'pwa-status'}
      aria-label={showInfo ? '앱 정보' : '앱 연결 및 업데이트'}
    >
      {showInfo && (
        <>
          <h1>앱 정보</h1>
          <div className="pwa-app-identity">
            <img src="/icons/icon-192.png" width="48" height="48" alt="" />
            <div>
              <p className="pwa-app-name">Leafory</p>
              <p className="pwa-app-version">v{__APP_VERSION__}</p>
            </div>
          </div>
          <div className="pwa-app-state">
            <p role="status">
              {applying ? '업데이트 적용 중' : labels[status]}
            </p>
            <p>
              마지막 확인:{' '}
              {checkedAt ? (
                <time dateTime={checkedAt.toISOString()}>
                  {localDateTime.format(checkedAt)}
                </time>
              ) : (
                '아직 확인하지 않았어요.'
              )}
            </p>
          </div>
          <div className="pwa-info-actions">
            <div>
              <button
                type="button"
                disabled={
                  status === 'checking' || applying || status === 'unsupported'
                }
                onClick={() => void check(true)}
              >
                업데이트 확인
              </button>
              <p>새 버전을 확인해요.</p>
            </div>
            <div>
              <button
                type="button"
                className="pwa-info-secondary"
                disabled={applying}
                onClick={() => {
                  if (safe()) window.location.reload()
                  else setError('진행 중인 작업을 마친 뒤 새로고침해 주세요.')
                }}
              >
                앱 새로고침
              </button>
              <p>화면을 다시 불러와요.</p>
            </div>
          </div>
          <BuildDetails />
        </>
      )}
      {!online && !showInfo && (
        <p role="status">
          {ready
            ? '오프라인이에요. 필요한 앱 파일이 저장돼 있으면 이 기기의 기록·캘린더·백업을 사용할 수 있어요. 사진 선택·파일 저장은 기기 지원에 따라 달라요. 외부 출처와 업데이트는 연결 후 이용해 주세요.'
            : '오프라인이에요. 아직 준비되지 않은 화면은 열리지 않을 수 있어요. 인터넷 연결 후 다시 열어 주세요.'}
        </p>
      )}
      {(waiting || changed) && (!dismissed || showInfo) && (
        <div>
          <p>
            새로운 Leafory가 준비됐어요! 새로운 기능과 개선 사항을 만나보세요.
          </p>
          {!canUpdate && (
            <p>작성 내용을 저장하고 이 화면을 나온 뒤 업데이트해 주세요.</p>
          )}
          <button
            type="button"
            disabled={!canUpdate || applying}
            onClick={apply}
          >
            {applying ? '업데이트 중…' : '업데이트 적용'}
          </button>
          {!showInfo && (
            <button type="button" onClick={() => setDismissed(true)}>
              나중에 할게요
            </button>
          )}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </aside>
  )
}
