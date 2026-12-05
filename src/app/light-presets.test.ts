// @vitest-environment node
import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { zipSync, unzipSync } from 'fflate'
import { createHash } from 'node:crypto'
import { testDatabase } from '../test/render-app'
import { LeaforyDatabase } from '../data/local/database'
import { createLocalRepositories } from '../data/local/repositories'
import { exportBackup, prepareBackup, restoreBackup } from './backup-service'
import { saveRecentLight } from './recent-light-service'
import { localDateTime } from './care-service'

let ctx: ReturnType<typeof testDatabase>
beforeEach(() => {
  ctx = testDatabase()
})
afterEach(async () => {
  await ctx.db.delete()
})
const jpeg = new Uint8Array([255, 216, 255, 224, 0, 2, 255, 217])
const sha = async (blob: Blob) =>
  createHash('sha256')
    .update(Buffer.from(await blob.arrayBuffer()))
    .digest('hex')
async function seed() {
  const plant = await ctx.repos.plants.create({
    name: '합성 식물',
    status: 'healthy',
  })
  const diary = await ctx.repos.diaries.create({
    plantId: plant.id,
    entryDate: '2026-01-01',
    condition: 'good',
  })
  const photo = await ctx.repos.photos.create({
    plantId: plant.id,
    entryId: diary.id,
    blob: new Blob([jpeg], { type: 'image/jpeg' }),
    mimeType: 'image/jpeg',
    capturedAt: '2026-01-01T00:00:00Z',
    sortOrder: 0,
  })
  const care = await ctx.repos.careEvents.create({
    plantId: plant.id,
    eventType: 'grow_light',
    occurredAt: '2026-01-01T12:00:00Z',
    durationMinutes: 480,
  })
  const preset = await ctx.repos.lightPresets.create({
    plantId: plant.id,
    name: '매일',
    durationMinutes: 480,
  })
  return { plant, diary, photo, care, preset }
}
type Manifest = {
  formatVersion: number
  data: { lightPresets?: { plantId: string; durationMinutes: number }[] }
}
async function mutate(edit: (m: Manifest) => void) {
  const blob = (await exportBackup(ctx.repos)).blob
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()))
  const manifest = JSON.parse(new TextDecoder().decode(files['metadata.json']))
  edit(manifest)
  files['metadata.json'] = new TextEncoder().encode(JSON.stringify(manifest))
  return new Blob([new Uint8Array(zipSync(files))])
}
describe('식물등 즐겨찾기와 백업', () => {
  it('식물별 CRUD·재개방·식물 삭제를 보장한다', async () => {
    const { plant, preset } = await seed()
    const other = await ctx.repos.plants.create({
      name: '다른 합성 식물',
      status: 'healthy',
    })
    await expect(
      ctx.repos.lightPresets.create({
        plantId: plant.id,
        name: ' ',
        durationMinutes: 480,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      ctx.repos.lightPresets.create({
        plantId: plant.id,
        name: '잘못됨',
        durationMinutes: 0,
      }),
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await ctx.repos.lightPresets.create({
      plantId: other.id,
      name: '별도',
      durationMinutes: 60,
    })
    await ctx.repos.lightPresets.update(preset.id, {
      name: '변경',
      durationMinutes: 120,
    })
    ctx.db.close()
    await ctx.db.open()
    expect(await ctx.repos.lightPresets.listByPlant(plant.id)).toMatchObject([
      { id: preset.id, name: '변경', durationMinutes: 120 },
    ])
    await ctx.repos.plants.delete(plant.id)
    expect(await ctx.repos.lightPresets.getById(preset.id)).toBeUndefined()
    expect(await ctx.repos.lightPresets.listByPlant(other.id)).toHaveLength(1)
  })
  it('v2 ZIP 왕복은 프리셋·사진·관계를 유지하고 v1은 프리셋 없는 전체 교체다', async () => {
    const { plant, preset, photo } = await seed()
    const hash = await sha(photo.blob)
    const v2 = await prepareBackup((await exportBackup(ctx.repos)).blob)
    expect(v2.formatVersion).toBe(2)
    const v1 = await prepareBackup(
      await mutate((m) => {
        m.formatVersion = 1
        delete m.data.lightPresets
      }),
    )
    expect(v1.formatVersion).toBe(1)
    await restoreBackup(ctx.repos, v1)
    expect(await ctx.repos.lightPresets.listByPlant(plant.id)).toHaveLength(0)
    expect(await sha((await ctx.repos.photos.getById(photo.id))!.blob)).toBe(
      hash,
    )
    await restoreBackup(ctx.repos, v2)
    expect(await ctx.repos.lightPresets.getById(preset.id)).toEqual(preset)
    expect(await sha((await ctx.repos.photos.getById(photo.id))!.blob)).toBe(
      hash,
    )
  })
  it('잘못된 프리셋 관계와 복원 실패는 기존 DB를 보존한다', async () => {
    const { preset } = await seed()
    await expect(
      prepareBackup(
        await mutate((m) => {
          m.data.lightPresets![0].plantId = crypto.randomUUID()
        }),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    await expect(
      prepareBackup(
        await mutate((m) => {
          m.data.lightPresets![0].durationMinutes = -1
        }),
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION' })
    const backup = await prepareBackup((await exportBackup(ctx.repos)).blob)
    const before = await ctx.repos.backup.snapshot()
    const fail = () => {
      throw new Error('synthetic write failure')
    }
    ctx.db.lightPresets.hook('creating', fail)
    try {
      await expect(restoreBackup(ctx.repos, backup)).rejects.toMatchObject({
        code: 'STORAGE',
      })
    } finally {
      ctx.db.lightPresets.hook('creating').unsubscribe(fail)
    }
    expect(await ctx.repos.backup.snapshot()).toEqual(before)
    expect(await ctx.repos.lightPresets.getById(preset.id)).toEqual(preset)
  })
  it('프리셋의 소속과 표시된 시간 및 실행·일시정지 타이머를 저장 시 재검증한다', async () => {
    const { plant, preset } = await seed()
    const now = new Date()
    const request = {
      plantId: plant.id,
      sourceId: preset.id,
      sourceKind: 'preset' as const,
      expectedDuration: 480,
      dateTime: localDateTime(now),
      requestId: crypto.randomUUID(),
      completed: true,
      duplicateConfirmed: false,
    }
    const other = await ctx.repos.plants.create({
      name: '다른 식물',
      status: 'healthy',
    })
    await expect(
      saveRecentLight(ctx.repos, { ...request, plantId: other.id }, now),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await ctx.repos.lightPresets.update(preset.id, { durationMinutes: 60 })
    await expect(
      saveRecentLight(ctx.repos, request, now),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    const timer = await ctx.repos.lightTimer.start(plant.id)
    await expect(
      saveRecentLight(ctx.repos, { ...request, expectedDuration: 60 }, now),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    await ctx.repos.lightTimer.pause(timer.sessionId, timer.revision)
    await expect(
      saveRecentLight(ctx.repos, { ...request, expectedDuration: 60 }, now),
    ).rejects.toMatchObject({ code: 'CONFLICT' })
    expect(await ctx.repos.lightPresets.getById(preset.id)).toMatchObject({
      durationMinutes: 60,
    })
  })
  it('실행 중 타이머가 있으면 복원을 차단한다', async () => {
    const { plant } = await seed()
    const backup = await prepareBackup((await exportBackup(ctx.repos)).blob)
    await ctx.repos.lightTimer.start(plant.id)
    await expect(restoreBackup(ctx.repos, backup)).rejects.toMatchObject({
      code: 'CONFLICT',
    })
    expect(await ctx.repos.lightPresets.listByPlant(plant.id)).toHaveLength(1)
  })
  it('v2 DB를 v3로 열어 기존 데이터 및 사진 해시를 보존한다', async () => {
    const { plant, diary, photo, care } = await seed()
    const timer = await ctx.repos.lightTimer.start(plant.id)
    const name = `legacy-${crypto.randomUUID()}`
    const legacy = new Dexie(name)
    legacy.version(1).stores({
      plants: 'id, createdAt',
      diaries: 'id, plantId, [plantId+entryDate]',
      photos: 'id, plantId, entryId, [plantId+sortOrder]',
      careEvents: 'id, plantId, [plantId+occurredAt], [plantId+eventType]',
    })
    legacy.version(2).stores({ timerState: 'id, plantId' })
    await legacy.open()
    await legacy.table('plants').add(plant)
    await legacy.table('diaries').add(diary)
    await legacy.table('photos').add(photo)
    await legacy.table('careEvents').add(care)
    await legacy.table('timerState').add(timer)
    legacy.close()
    const migrated = new LeaforyDatabase(name)
    const repos = createLocalRepositories(migrated)
    try {
      await migrated.open()
      expect(await repos.plants.getById(plant.id)).toEqual(plant)
      expect(await repos.diaries.getById(diary.id)).toEqual(diary)
      expect(await repos.careEvents.getById(care.id)).toEqual(care)
      expect(await repos.lightTimer.get()).toEqual(timer)
      expect(await sha((await repos.photos.getById(photo.id))!.blob)).toBe(
        await sha(photo.blob),
      )
      expect(await repos.lightPresets.listByPlant(plant.id)).toEqual([])
      migrated.close()
      await legacy.open()
      expect(await legacy.table('plants').get(plant.id)).toEqual(plant)
      legacy.close()
      await migrated.open()
      expect(await repos.plants.getById(plant.id)).toEqual(plant)
      expect(await sha((await repos.photos.getById(photo.id))!.blob)).toBe(
        await sha(photo.blob),
      )
      expect(await repos.lightTimer.get()).toEqual(timer)
    } finally {
      await migrated.delete()
    }
  })
})
