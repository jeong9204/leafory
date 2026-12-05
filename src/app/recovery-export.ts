import type { AsyncZippable } from 'fflate'
import type { LocalDataSnapshot } from '../domain/backup'
import type { Repositories } from '../domain/repositories'
import { MAX_BACKUP_BYTES, packBackup } from '../lib/backup-zip'

/** Orphans are reported without editing or inferring their intended owner. */
export function orphanedPresets(data: LocalDataSnapshot) {
  const plantIds = new Set(data.plants.map((plant) => plant.id))
  return data.lightPresets.filter((preset) => !plantIds.has(preset.plantId))
}

/** Count only observable broken relationships; do not attempt to repair them. */
export function relationIssueCount(data: LocalDataSnapshot) {
  const plants = new Map(data.plants.map((plant) => [plant.id, plant]))
  const diaries = new Map(data.diaries.map((diary) => [diary.id, diary]))
  const photos = new Map(data.photos.map((photo) => [photo.id, photo]))
  let count = 0
  for (const item of [
    ...data.diaries,
    ...data.photos,
    ...data.careEvents,
    ...data.lightPresets,
  ])
    if (!plants.has(item.plantId)) count++
  for (const photo of data.photos)
    if (photo.entryId && diaries.get(photo.entryId)?.plantId !== photo.plantId)
      count++
  for (const plant of data.plants)
    if (
      plant.coverPhotoId &&
      photos.get(plant.coverPhotoId)?.plantId !== plant.id
    )
      count++
  return count
}

/** Separate, unencrypted forensic export; never accepted as a normal backup ZIP. */
export async function exportRecoveryArchive(
  repos: Repositories,
  now = new Date(),
) {
  const { data, timer } = await repos.runInTransaction(async (tx) => ({
    data: await tx.backup.snapshot(),
    timer: await tx.lightTimer.get(),
  }))
  const files: AsyncZippable = {}
  let bytes = 0
  const photos = []
  for (const [index, photo] of data.photos.entries()) {
    if (!(photo.blob instanceof Blob))
      throw new Error('사진 데이터를 읽을 수 없어요.')
    bytes += photo.blob.size
    if (bytes > MAX_BACKUP_BYTES)
      throw new Error('복구 파일이 100MiB 제한을 초과해요.')
    const { blob, ...record } = photo
    const path = `photos/${index}.bin`
    files[path] = new Uint8Array(await blob.arrayBuffer())
    photos.push({ ...record, blobPath: path, blobType: blob.type })
  }
  const metadata = new TextEncoder().encode(
    JSON.stringify({
      format: 'leafory-recovery-only',
      version: 1,
      createdAt: now.toISOString(),
      note: '진단용 원본 복구 자료이며 일반 백업 복원에 사용할 수 없습니다.',
      timer: timer ?? null,
      data: { ...data, photos },
    }),
  )
  if (bytes + metadata.length > MAX_BACKUP_BYTES)
    throw new Error('복구 파일이 100MiB 제한을 초과해요.')
  files['recovery.json'] = metadata
  const zipped = await packBackup(files)
  if (zipped.byteLength > MAX_BACKUP_BYTES)
    throw new Error('복구 파일이 100MiB 제한을 초과해요.')
  return {
    presets: orphanedPresets(data),
    blob: new Blob([new Uint8Array(zipped)], { type: 'application/zip' }),
    filename: `leafory-recovery-${now.toISOString().replace(/[:.]/g, '-')}.zip`,
  }
}
