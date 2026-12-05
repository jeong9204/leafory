// @vitest-environment node
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { describe, expect, it } from 'vitest'
import { LeaforyDatabase } from '../data/local/database'
import { createLocalRepositories } from '../data/local/repositories'
import { exportBackup } from './backup-service'

// DB table operations reflect the existing production v2 repository's deletion
// and full-replacement transactions; these tests deliberately use synthetic DBs.
function legacyDatabase(name: string) {
  const db = new Dexie(name)
  db.version(1).stores({
    plants: 'id, createdAt',
    diaries: 'id, plantId, [plantId+entryDate]',
    photos: 'id, plantId, entryId, [plantId+sortOrder]',
    careEvents: 'id, plantId, [plantId+occurredAt], [plantId+eventType]',
  })
  db.version(2).stores({ timerState: 'id, plantId' })
  return db
}

describe('구버전으로 돌아갔을 때의 DB 관계 위험', () => {
  it.each(['plant-delete', 'full-restore'] as const)(
    'v2 %s 작업은 v3 프리셋을 정리할 수 없다',
    async (operation) => {
      const name = `rollback-synthetic-${crypto.randomUUID()}`
      const current = new LeaforyDatabase(name)
      const repos = createLocalRepositories(current)
      const legacy = legacyDatabase(name)
      try {
        const plant = await repos.plants.create({
          name: '합성',
          status: 'healthy',
        })
        const preset = await repos.lightPresets.create({
          plantId: plant.id,
          name: '합성 프리셋',
          durationMinutes: 480,
        })
        current.close()
        await legacy.open()
        const plants = legacy.table('plants')
        const diaries = legacy.table('diaries')
        const photos = legacy.table('photos')
        const care = legacy.table('careEvents')
        const timer = legacy.table('timerState')
        await legacy.transaction(
          'rw',
          [plants, diaries, photos, care, timer],
          async () => {
            if (operation === 'plant-delete') {
              await diaries.where('plantId').equals(plant.id).delete()
              await photos.where('plantId').equals(plant.id).delete()
              await care.where('plantId').equals(plant.id).delete()
              await plants.delete(plant.id)
            } else {
              for (const table of [plants, diaries, photos, care])
                await table.clear()
            }
          },
        )
        legacy.close()
        await current.open()
        expect(await current.plants.get(plant.id)).toBeUndefined()
        expect(await current.lightPresets.get(preset.id)).toMatchObject({
          plantId: plant.id,
        })
        await expect(exportBackup(repos)).rejects.toThrow('연결된 식물')
        expect(await current.lightPresets.get(preset.id)).toBeDefined()
      } finally {
        legacy.close()
        await current.delete()
      }
    },
  )
})
