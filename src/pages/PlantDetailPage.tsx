import { LightScheduleCard } from '../components/plant-detail/LightScheduleCard'
import {
  NavigationLink as Link,
  BackLink,
} from '../components/navigation/NavigationLink'
import { useCallback, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  MoreHorizontal,
  Images,
  NotebookText,
  Pencil,
  Trash2,
} from 'lucide-react'
import { useLocation, useParams } from 'react-router'
import { PlantSummary } from '../components/plant-detail/PlantSummary'
import { PlantRecordTabs } from '../components/plant-detail/PlantRecordTabs'
import { DataFeedback } from '../components/plants/DataFeedback'
import { DeletePlantDialog } from '../components/plants/DeletePlantDialog'
import { useRepositories } from '../app/repository-context'
import { loadPlant } from '../app/plant-service'
import { useRepositoryQuery } from '../hooks/useRepositoryQuery'
import { RepositoryError } from '../domain/errors'
import { WateringCard } from '../components/plant-detail/WateringCard'
import { RecentLightCard } from '../components/plant-detail/RecentLightCard'
import { LightTimerCard } from '../components/timer/LightTimerCard'
import { usePlantDetailScroll } from '../hooks/usePlantDetailScroll'
import './plant-detail.css'

export function PlantDetailPage() {
  const { id = '' } = useParams()
  const { hash, key: navigationKey } = useLocation()
  const { repositories } = useRepositories()
  const query = useCallback(
    () => loadPlant(repositories, id),
    [repositories, id],
  )
  const { result, reload, warm } = useRepositoryQuery(
    query,
    true,
    `plant:${id}`,
  )
  const page = useRef<HTMLDivElement>(null)
  const scroll = usePlantDetailScroll(result.status === 'success', page, warm)
  const [menu, setMenu] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  if (result.status === 'loading') return <DataFeedback />
  if (result.status === 'error') {
    if (
      !(result.error instanceof RepositoryError) ||
      result.error.code !== 'NOT_FOUND'
    )
      return <DataFeedback error retry={reload} />
    return (
      <section className="detail-page detail-not-found">
        <h1>식물을 찾을 수 없습니다</h1>
        <p>삭제되었거나 주소가 올바르지 않아요.</p>
        <Link to="/">내 식물로 돌아가기</Link>
      </section>
    )
  }
  const view = result.data
  const { plant } = view
  return (
    <div className="detail-page" ref={page} onClickCapture={scroll.beforeLink}>
      <header className="detail-header">
        <BackLink
          fallback="/"
          aria-label="내 식물 목록으로 돌아가기"
          className="detail-back"
        >
          <ChevronLeft aria-hidden="true" />
        </BackLink>
        <div className="min-w-0">
          <h1>{plant.name}</h1>
          <p lang="la">{plant.species || '학명 미등록'}</p>
        </div>
        <div
          className="plant-manage-menu"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setMenu(false)
              menuButton.current?.focus()
            }
          }}
        >
          <button
            ref={menuButton}
            type="button"
            className="detail-header-more"
            aria-label="식물 관리 메뉴"
            aria-expanded={menu}
            onClick={() => setMenu((value) => !value)}
          >
            <MoreHorizontal aria-hidden="true" />
          </button>
          {menu && (
            <div className="plant-menu-panel surface">
              <Link to={`/plants/${plant.id}/edit`}>
                <Pencil aria-hidden="true" />
                정보 수정
              </Link>
              <button
                type="button"
                onClick={() => {
                  setMenu(false)
                  setConfirm(true)
                }}
              >
                <Trash2 aria-hidden="true" />
                식물 삭제
              </button>
            </div>
          )}
        </div>
      </header>
      <PlantSummary
        view={view}
        message={'오늘도 천천히\n함께 자라고 있어요.'}
        recordCount={view.recordCount}
      />
      <div className="detail-actions">
        <Link to={`/plants/${plant.id}/care/new`}>
          <Pencil aria-hidden="true" />
          빠른 기록
        </Link>
        <Link to={`/plants/${plant.id}/diary/new`}>
          <NotebookText aria-hidden="true" />
          일기 쓰기
        </Link>
      </div>
      <Link to={`/plants/${plant.id}/compare`} className="detail-growth-link">
        <Images aria-hidden="true" size={18} />
        성장 비교
      </Link>
      <WateringCard
        key={`watering-${plant.id}`}
        plant={plant}
        events={view.waterings}
      />
      <LightScheduleCard key={`recurring-${plant.id}`} plant={plant} />
      <RecentLightCard key={plant.id} plantId={plant.id} />
      <LightTimerCard plantId={plant.id} />
      <PlantRecordTabs
        key={`${plant.id}:${hash}`}
        plantId={plant.id}
        anchorHash={hash}
        anchorNavigationKey={navigationKey}
        preserveScrollOnReturn={scroll.restoring}
        initialTab={scroll.initialTab}
        entries={view.entries}
        photos={view.gallery}
      />
      <section
        aria-labelledby="plant-memo-heading"
        className="detail-memo surface"
      >
        <div className="detail-memo-heading">
          <span className="detail-memo-icon">
            <NotebookText aria-hidden="true" />
          </span>
          <h2 id="plant-memo-heading">식물 메모</h2>
          <Link to={`/plants/${plant.id}/edit`} className="memo-edit-link">
            수정하기
            <ChevronRight aria-hidden="true" />
          </Link>
        </div>
        <p>{plant.memo || '아직 메모가 없어요.'}</p>
      </section>
      <DeletePlantDialog
        plant={plant}
        open={confirm}
        onClose={() => {
          setConfirm(false)
          menuButton.current?.focus()
        }}
      />
    </div>
  )
}
