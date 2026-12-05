import Dexie from 'dexie'
import type { Table } from 'dexie'
import { RepositoryError } from '../../domain/errors'
import type {
  CareEvent,
  DiaryEntry,
  DiaryPhoto,
  Plant,
  GrowLightTimer,
  LightPreset,
} from '../../domain/models'

/** Additive migrations only; never reset existing user tables. */
export class LeaforyDatabase extends Dexie {
  plants!: Table<Plant, string>
  diaries!: Table<DiaryEntry, string>
  photos!: Table<DiaryPhoto, string>
  careEvents!: Table<CareEvent, string>
  timerState!: Table<GrowLightTimer, string>
  lightPresets!: Table<LightPreset, string>
  private superseded = false

  assertCurrentVersion() {
    if (this.superseded)
      throw new RepositoryError(
        'CONFLICT',
        '다른 창에서 저장소가 변경됐어요. 입력 내용을 따로 보관한 뒤 앱을 다시 열어 주세요.',
      )
  }

  constructor(name = 'leafory') {
    super(name)
    this.version(1).stores({
      plants: 'id, createdAt',
      diaries: 'id, plantId, [plantId+entryDate]',
      photos: 'id, plantId, entryId, [plantId+sortOrder]',
      careEvents: 'id, plantId, [plantId+occurredAt], [plantId+eventType]',
    })
    this.version(2).stores({ timerState: 'id, plantId' })
    this.version(3).stores({ lightPresets: 'id, plantId' })
    this.on('versionchange', (event) => {
      this.superseded = true
      if (name === 'leafory' && typeof window !== 'undefined')
        window.dispatchEvent(new Event('leafory-db-versionchange'))
      // Dexie's default listener closes the connection; guarded repositories
      // must not silently reopen this instance against a newer schema.
      void event
    })
    this.on('blocked', () => {
      if (name === 'leafory' && typeof window !== 'undefined')
        window.dispatchEvent(new Event('leafory-db-blocked'))
    })
  }
}
