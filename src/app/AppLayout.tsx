import { CareSettings } from '../components/care/CareSettings'
import { CareCenter } from '../components/care/CareCenter'
import { Link, Outlet, useLocation, useMatch } from 'react-router'
import { useEffect, useLayoutEffect, useState } from 'react'
import { PwaStatus } from '../pwa/PwaStatus'
import { BottomNavigation } from '../components/BottomNavigation'

export function AppLayout() {
  const pathname = useLocation().pathname
  const [databaseWarning, setDatabaseWarning] = useState('')
  useEffect(() => {
    const changed = () =>
      setDatabaseWarning(
        '다른 창에서 저장소 버전이 변경됐어요. 저장하지 않은 내용을 따로 보관한 뒤 앱을 다시 열어 주세요.',
      )
    const blocked = () =>
      setDatabaseWarning(
        '다른 Leafory 창 때문에 저장소를 열 수 없어요. 다른 창의 작성 내용을 보관하고 닫은 뒤 다시 시도해 주세요.',
      )
    window.addEventListener('leafory-db-versionchange', changed)
    window.addEventListener('leafory-db-blocked', blocked)
    return () => {
      window.removeEventListener('leafory-db-versionchange', changed)
      window.removeEventListener('leafory-db-blocked', blocked)
    }
  }, [])
  const isHome = pathname === '/'
  useLayoutEffect(() => {
    if (isHome) return
    const meta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]',
    )
    if (!meta) return
    // Read the same CSS token as the fixed edge before the new route paints.
    const color = getComputedStyle(document.documentElement)
      .getPropertyValue('--pwa-top')
      .trim()
    if (!color) return
    const homeColor = meta.content
    meta.content = color
    return () => {
      meta.content = homeColor
    }
  }, [isHome])
  const isDetail =
    Boolean(useMatch('/plants/:id')) && pathname !== '/plants/new'
  const isEdit = Boolean(useMatch('/plants/:id/edit'))
  const isCare = Boolean(useMatch('/plants/:id/care/*'))
  const isDiary = Boolean(useMatch('/plants/:id/diary/*'))
  const isGrowth = Boolean(useMatch('/plants/:id/compare'))
  const isForm = isEdit || pathname === '/plants/new' || isCare || isDiary
  const hasOwnHeader =
    isHome ||
    isDetail ||
    isGrowth ||
    isForm ||
    pathname === '/backup' ||
    pathname === '/calendar' ||
    pathname === '/install' ||
    pathname === '/records' ||
    pathname === '/settings'
  return (
    <div
      className={`app-shell ${isHome ? '' : 'subpage-shell'} ${isForm ? 'form-shell' : ''}`}
    >
      <div className="pwa-scroll-edge" aria-hidden="true" />
      <a href="#main-content" className="skip-link">
        본문으로 건너뛰기
      </a>
      {databaseWarning && (
        <p className="pwa-status" role="alert">
          {databaseWarning}
        </p>
      )}
      {pathname !== '/settings' && (
        <PwaStatus canUpdate={!isForm && pathname !== '/backup'} />
      )}
      {!hasOwnHeader && (
        <header className="px-5 pt-6">
          <Link
            to="/"
            className="inline-flex min-h-11 items-center font-semibold text-forest"
          >
            ← Leafory
          </Link>
          <Link to="/plants/new" className="ml-6 underline">
            식물 등록
          </Link>
        </header>
      )}
      <main id="main-content" className={hasOwnHeader ? '' : 'px-5 py-6'}>
        {pathname === '/settings' && <PwaStatus canUpdate showInfo />}
        {pathname === '/settings' && <CareSettings />}
        <Outlet />
        {!isHome && !isForm && (isDetail || pathname === '/records') && (
          <CareCenter compact />
        )}
      </main>
      {!isForm && <BottomNavigation />}
    </div>
  )
}
