// @vitest-environment node
import 'fake-indexeddb/auto'
import { createHash } from 'node:crypto'
import { unzipSync, zipSync } from 'fflate'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { LeaforyDatabase } from '../data/local/database'
import { createLocalRepositories } from '../data/local/repositories'
import { exportBackup, prepareBackup, restoreBackup } from './backup-service'
import { MAX_BACKUP_BYTES } from '../lib/backup-zip'

const databases: LeaforyDatabase[] = []
function isolated() {
  const db = new LeaforyDatabase(`phase-16b1-${crypto.randomUUID()}`)
  databases.push(db)
  return { db, repos: createLocalRepositories(db) }
}
afterEach(async () => {
  await Promise.all(databases.splice(0).map((db) => db.delete()))
})
const hash = async (blob: Blob) =>
  createHash('sha256')
    .update(Buffer.from(await blob.arrayBuffer()))
    .digest('hex')
const jpeg = new Uint8Array([255, 216, 255, 224, 0, 2, 255, 217])

describe('출시 전 격리 ZIP 이전', () => {
  it('별도 DB로 사진과 관계를 복원하고 종료된 타이머 기록은 유지한다', async () => {
    const source = isolated()
    const target = isolated()
    const plant = await source.repos.plants.create({
      name: '합성 QA',
      status: 'healthy',
    })
    const diary = await source.repos.diaries.create({
      plantId: plant.id,
      entryDate: '2026-01-02',
      condition: 'good',
      content: '합성 기록',
    })
    const photo = await source.repos.photos.create({
      plantId: plant.id,
      entryId: diary.id,
      blob: new Blob([jpeg], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg',
      capturedAt: '2026-01-02T01:00:00Z',
      sortOrder: 0,
    })
    await source.repos.plants.update(plant.id, { coverPhotoId: photo.id })
    await source.repos.careEvents.create({
      plantId: plant.id,
      eventType: 'watering',
      occurredAt: '2026-01-02T02:00:00Z',
    })
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const timer = await source.repos.lightTimer.start(plant.id)
      vi.setSystemTime(Date.now() + 180_000)
      const paused = await source.repos.lightTimer.pause(
        timer.sessionId,
        timer.revision,
      )
      const event = await source.repos.lightTimer.finish(
        paused.sessionId,
        paused.revision,
      )
      expect(event.id).toBe(timer.sessionId)
      expect(event.durationMinutes).toBe(3)
    } finally {
      vi.useRealTimers()
    }
    expect(await target.repos.backup.counts()).toEqual({
      plants: 0,
      diaries: 0,
      photos: 0,
      careEvents: 0,
      lightPresets: 0,
    })
    const preset = await source.repos.lightPresets.create({
      plantId: plant.id,
      name: '합성 즐겨찾기',
      durationMinutes: 480,
    })
    const before = await source.repos.backup.snapshot()
    const exported = await exportBackup(source.repos)
    const v2files = unzipSync(new Uint8Array(await exported.blob.arrayBuffer()))
    const v2manifest = JSON.parse(
      new TextDecoder().decode(v2files['metadata.json']),
    )
    expect(v2manifest.formatVersion).toBe(2)
    expect(Object.keys(v2manifest.data).sort()).toEqual([
      'careEvents',
      'diaries',
      'lightPresets',
      'photos',
      'plants',
    ])
    expect(v2manifest.data.lightPresets).toEqual([preset])
    const prepared = await prepareBackup(exported.blob)
    expect(prepared.formatVersion).toBe(2)
    await restoreBackup(target.repos, prepared)
    target.db.close()
    const reopened = new LeaforyDatabase(target.db.name)
    databases.push(reopened)
    const restored = await createLocalRepositories(reopened).backup.snapshot()
    expect(restored.plants).toEqual(before.plants)
    expect(restored.diaries).toEqual(before.diaries)
    expect(restored.careEvents).toEqual(before.careEvents)
    expect(restored.lightPresets).toEqual(before.lightPresets)
    expect(restored.photos.map((p) => ({ ...p, blob: undefined }))).toEqual(
      before.photos.map((p) => ({ ...p, blob: undefined })),
    )
    expect(await Promise.all(restored.photos.map((p) => hash(p.blob)))).toEqual(
      await Promise.all(before.photos.map((p) => hash(p.blob))),
    )
    expect(
      await createLocalRepositories(reopened).lightTimer.get(),
    ).toBeUndefined()
    reopened.close()
  })

  it('ZIP v1의 원래 구조를 읽어 관계와 사진 해시를 보존하고 기존 즐겨찾기를 교체한다', async () => {
    const source = isolated()
    const target = isolated()
    const plant = await source.repos.plants.create({
      name: 'v1 합성 식물',
      status: 'healthy',
    })
    const diary = await source.repos.diaries.create({
      plantId: plant.id,
      entryDate: '2026-01-02',
      condition: 'good',
    })
    const photo = await source.repos.photos.create({
      plantId: plant.id,
      entryId: diary.id,
      blob: new Blob([jpeg], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg',
      capturedAt: '2026-01-02T01:00:00Z',
      sortOrder: 0,
    })
    await source.repos.plants.update(plant.id, { coverPhotoId: photo.id })
    const event = await source.repos.careEvents.create({
      plantId: plant.id,
      eventType: 'grow_light',
      occurredAt: '2026-01-02T02:00:00Z',
      durationMinutes: 480,
    })
    const existing = await target.repos.plants.create({
      name: '교체될 합성 식물',
      status: 'healthy',
    })
    await target.repos.lightPresets.create({
      plantId: existing.id,
      name: '교체될 즐겨찾기',
      durationMinutes: 60,
    })
    const files = unzipSync(
      new Uint8Array(
        await (await exportBackup(source.repos)).blob.arrayBuffer(),
      ),
    )
    const manifest = JSON.parse(
      new TextDecoder().decode(files['metadata.json']),
    )
    manifest.formatVersion = 1
    delete manifest.data.lightPresets
    expect(Object.keys(manifest.data).sort()).toEqual([
      'careEvents',
      'diaries',
      'photos',
      'plants',
    ])
    files['metadata.json'] = new TextEncoder().encode(JSON.stringify(manifest))
    const prepared = await prepareBackup(
      new Blob([new Uint8Array(zipSync(files))]),
    )
    expect(prepared.formatVersion).toBe(1)
    expect(prepared.data.lightPresets).toEqual([])
    await restoreBackup(target.repos, prepared)
    const after = await target.repos.backup.snapshot()
    expect(after.plants[0].id).toBe(plant.id)
    expect(after.plants[0].coverPhotoId).toBe(photo.id)
    expect(after.diaries[0]).toMatchObject({ id: diary.id, plantId: plant.id })
    expect(after.photos[0]).toMatchObject({
      id: photo.id,
      plantId: plant.id,
      entryId: diary.id,
    })
    expect(after.careEvents[0]).toMatchObject({
      id: event.id,
      plantId: plant.id,
      durationMinutes: 480,
    })
    expect(await hash(after.photos[0].blob)).toBe(await hash(photo.blob))
    expect(after.lightPresets).toEqual([])
  })

  it.each(['running', 'paused'] as const)(
    '%s 타이머가 있으면 복원을 막고 기존 데이터와 사진을 보존한다',
    async (status) => {
      const source = isolated()
      const plant = await source.repos.plants.create({
        name: '보존 QA',
        status: 'healthy',
      })
      const photo = await source.repos.photos.create({
        plantId: plant.id,
        blob: new Blob([jpeg], { type: 'image/jpeg' }),
        mimeType: 'image/jpeg',
        capturedAt: '2026-01-02T01:00:00Z',
        sortOrder: 0,
      })
      const backup = await prepareBackup(
        (await exportBackup(source.repos)).blob,
      )
      let timer = await source.repos.lightTimer.start(plant.id)
      if (status === 'paused')
        timer = await source.repos.lightTimer.pause(
          timer.sessionId,
          timer.revision,
        )
      const during = await prepareBackup(
        (await exportBackup(source.repos)).blob,
      )
      expect(Object.keys(during.data).sort()).toEqual([
        'careEvents',
        'diaries',
        'lightPresets',
        'photos',
        'plants',
      ])
      await expect(restoreBackup(source.repos, backup)).rejects.toMatchObject({
        code: 'CONFLICT',
      })
      expect(await source.repos.lightTimer.get()).toEqual(timer)
      expect(
        await hash((await source.repos.photos.getById(photo.id))!.blob),
      ).toBe(await hash(photo.blob))
      expect(await source.repos.plants.getById(plant.id)).toEqual(plant)
    },
  )

  it('사진 교체 중 저장 공간 오류가 나면 기존 사진 해시와 모든 기록을 보존한다', async () => {
    const source = isolated()
    const plant = await source.repos.plants.create({
      name: '오류 주입 QA',
      status: 'healthy',
    })
    const photo = await source.repos.photos.create({
      plantId: plant.id,
      blob: new Blob([jpeg], { type: 'image/jpeg' }),
      mimeType: 'image/jpeg',
      capturedAt: '2026-01-02T01:00:00Z',
      sortOrder: 0,
    })
    const backup = await prepareBackup((await exportBackup(source.repos)).blob)
    await source.repos.plants.create({
      name: '롤백 보호 QA',
      status: 'healthy',
    })
    const before = await source.repos.backup.snapshot()
    const beforeHash = await hash(photo.blob)
    const fail = () => {
      throw new DOMException('quota exceeded', 'QuotaExceededError')
    }
    source.db.photos.hook('creating', fail)
    try {
      await expect(restoreBackup(source.repos, backup)).rejects.toMatchObject({
        code: 'STORAGE',
      })
    } finally {
      source.db.photos.hook('creating').unsubscribe(fail)
    }
    const after = await source.repos.backup.snapshot()
    expect(after.plants).toEqual(before.plants)
    expect(after.diaries).toEqual(before.diaries)
    expect(after.careEvents).toEqual(before.careEvents)
    expect(after.photos.map((p) => ({ ...p, blob: undefined }))).toEqual(
      before.photos.map((p) => ({ ...p, blob: undefined })),
    )
    expect(await hash(after.photos[0].blob)).toBe(beforeHash)
  })

  it('실제 99MiB 손상 파일은 안전하게 거부하고 DB를 보존한다', async () => {
    const source = isolated()
    const plant = await source.repos.plants.create({
      name: '대형 파일 QA',
      status: 'healthy',
    })
    const block = new Uint8Array(1024 * 1024)
    const file = new Blob(Array.from({ length: 99 }, () => block))
    expect(file.size).toBe(99 * 1024 * 1024)
    await expect(prepareBackup(file)).rejects.toMatchObject({
      code: 'VALIDATION',
    })
    expect(await source.repos.plants.getById(plant.id)).toEqual(plant)
  })

  it('100MiB 초과 파일은 읽기 전에 거절하고 경계 이하는 ZIP 검증으로 넘긴다', async () => {
    class SizedBlob extends Blob {
      private readonly reportedSize: number
      constructor(reportedSize: number) {
        super()
        this.reportedSize = reportedSize
      }
      override get size() {
        return this.reportedSize
      }
      reads = 0
      override async arrayBuffer() {
        this.reads++
        return new Uint8Array(30).buffer
      }
    }
    const oversized = new SizedBlob(MAX_BACKUP_BYTES + 1)
    await expect(prepareBackup(oversized)).rejects.toMatchObject({
      code: 'VALIDATION',
      message: expect.stringContaining('100MiB'),
    })
    expect(oversized.reads).toBe(0)
    for (const size of [MAX_BACKUP_BYTES, MAX_BACKUP_BYTES - 1]) {
      const withinLimit = new SizedBlob(size)
      await expect(prepareBackup(withinLimit)).rejects.toMatchObject({
        code: 'VALIDATION',
        message: expect.stringContaining('손상되었거나 지원하지 않는 ZIP 구조'),
      })
      expect(withinLimit.reads).toBe(1)
    }
  })
})
