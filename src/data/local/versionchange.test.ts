// @vitest-environment node
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { expect, it } from 'vitest'
import { LeaforyDatabase } from './database'
import { createLocalRepositories } from './repositories'

it('상위 DB 버전이 열리면 이전 인스턴스는 다시 열어 쓰지 않는다', async () => {
  const name = `versionchange-${crypto.randomUUID()}`
  const db = new LeaforyDatabase(name)
  const repos = createLocalRepositories(db)
  const newer = new Dexie(name)
  newer.version(1).stores({
    plants: 'id, createdAt',
    diaries: 'id, plantId, [plantId+entryDate]',
    photos: 'id, plantId, entryId, [plantId+sortOrder]',
    careEvents: 'id, plantId, [plantId+occurredAt], [plantId+eventType]',
  })
  newer.version(2).stores({ timerState: 'id, plantId' })
  newer.version(3).stores({ lightPresets: 'id, plantId' })
  newer.version(4).stores({ future: 'id' })
  try {
    const plant = await repos.plants.create({ name: '합성', status: 'healthy' })
    await newer.open()
    await expect(
      repos.plants.update(plant.id, { name: '오래된 쓰기' }),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await newer.table('plants').get(plant.id)).toMatchObject({
      name: '합성',
    })
  } finally {
    db.close()
    await newer.delete()
  }
})
