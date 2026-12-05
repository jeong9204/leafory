// @vitest-environment node
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { unzipSync } from 'fflate'
import { createHash } from 'node:crypto'
import { testDatabase } from '../test/render-app'
import { exportBackup, prepareBackup } from './backup-service'
import {
  exportRecoveryArchive,
  orphanedPresets,
  relationIssueCount,
} from './recovery-export'

describe('관계 오류의 비파괴 복구 자료', () => {
  it('고아 원본과 사진 바이트 및 실행 타이머를 보존하고 일반 ZIP으로 거부한다', async () => {
    const { db, repos } = testDatabase()
    try {
      const plant = await repos.plants.create({
        name: '합성 식물',
        status: 'healthy',
      })
      const diary = await repos.diaries.create({
        plantId: plant.id,
        entryDate: '2026-01-01',
        condition: 'good',
      })
      const photo = await repos.photos.create({
        plantId: plant.id,
        entryId: diary.id,
        blob: new Blob([new Uint8Array([255, 216, 255, 217])], {
          type: 'image/jpeg',
        }),
        mimeType: 'image/jpeg',
        capturedAt: '2026-01-01T00:00:00Z',
        sortOrder: 0,
      })
      const preset = await repos.lightPresets.create({
        plantId: plant.id,
        name: '합성',
        durationMinutes: 480,
      })
      const timer = await repos.lightTimer.start(plant.id)
      await db.lightPresets.put({ ...preset, plantId: crypto.randomUUID() })
      const before = await repos.backup.snapshot()
      expect(orphanedPresets(before)).toHaveLength(1)
      expect(relationIssueCount(before)).toBe(1)
      expect(
        relationIssueCount({
          ...before,
          photos: before.photos.map((row) => ({
            ...row,
            entryId: crypto.randomUUID(),
          })),
        }),
      ).toBe(2)
      await expect(exportBackup(repos)).rejects.toThrow()
      const archive = await exportRecoveryArchive(repos)
      const files = unzipSync(new Uint8Array(await archive.blob.arrayBuffer()))
      const manifest = JSON.parse(
        new TextDecoder().decode(files['recovery.json']),
      )
      expect(manifest.format).toBe('leafory-recovery-only')
      expect(manifest.timer).toEqual(timer)
      expect(manifest.data.lightPresets).toEqual(before.lightPresets)
      expect(manifest.data.diaries).toEqual(before.diaries)
      expect(
        createHash('sha256').update(files['photos/0.bin']).digest('hex'),
      ).toBe(
        createHash('sha256')
          .update(Buffer.from(await photo.blob.arrayBuffer()))
          .digest('hex'),
      )
      await expect(prepareBackup(archive.blob)).rejects.toThrow()
      expect(await repos.backup.snapshot()).toEqual(before)
      expect(await repos.lightTimer.get()).toEqual(timer)

      const [orphan] = archive.presets
      const target = await repos.plants.create({
        name: '복구 대상 합성 식물',
        status: 'healthy',
      })
      const snapshot = await repos.backup.snapshot()

      await expect(
        repos.lightPresets.relinkOrphan(orphan, {
          ...target,
          name: '이전 이름',
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      await expect(
        repos.lightPresets.relinkOrphan(orphan, {
          ...target,
          id: crypto.randomUUID(),
        }),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      await expect(
        repos.lightPresets.relinkOrphan(
          { ...orphan, durationMinutes: 1 },
          target,
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      await expect(
        repos.lightPresets.relinkOrphan(
          { ...orphan, plantId: plant.id },
          target,
        ),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(await repos.backup.snapshot()).toEqual(snapshot)
      const recovered = await repos.lightPresets.relinkOrphan(orphan, target)
      expect(recovered).toMatchObject({
        id: orphan.id,
        createdAt: orphan.createdAt,
        name: orphan.name,
        durationMinutes: orphan.durationMinutes,
        plantId: target.id,
      })
      await expect(
        repos.lightPresets.relinkOrphan(orphan, target),
      ).rejects.toMatchObject({ code: 'CONFLICT' })
      expect(await repos.backup.snapshot()).toEqual({
        ...snapshot,
        lightPresets: [recovered],
      })
      expect(await repos.lightTimer.get()).toEqual(timer)
      const normalBackup = await exportBackup(repos)
      await expect(prepareBackup(normalBackup.blob)).resolves.toMatchObject({
        data: { lightPresets: [recovered] },
      })
    } finally {
      await db.delete()
    }
  })
})
