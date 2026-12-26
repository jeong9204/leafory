/** UUID strings are checked at the repository boundary. */
export type UUID = string
export type LocalDate = string // YYYY-MM-DD, calendar date without timezone
export type IsoDateTime = string // ISO datetime with timezone; persisted as UTC

export type WateringConfig = (
  { mode: 'recommended' } | { mode: 'manual'; days: number }
) & { time: string }

export type WateringSchedule = WateringConfig & {
  exception?: {
    kind: 'snooze' | 'skip'
    eventId: UUID
    occurredAt: IsoDateTime
    date: LocalDate
    reason?: string
  }
}

export interface LightConfig {
  name: string
  enabled: boolean
  start: string
  end: string
  weekdays: number[]
  mode: 'manual' | 'confirm' | 'auto'
  memo?: string
}
export interface LightSchedule extends LightConfig {
  id: UUID
  from: LocalDate
  pausedThrough?: LocalDate
  skipDate?: LocalDate
  reviewThrough?: LocalDate
}
export interface Plant {
  lightSchedule?: LightSchedule
  wateringSchedule?: WateringSchedule
  id: UUID
  name: string
  species?: string
  acquiredAt?: LocalDate
  status: 'healthy' | 'observing' | 'concern'
  memo?: string
  coverPhotoId?: UUID
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
}
export interface DiaryEntry {
  id: UUID
  plantId: UUID
  entryDate: LocalDate
  condition: 'good' | 'normal' | 'concern'
  title?: string
  content?: string
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
}
export interface DiaryPhoto {
  id: UUID
  plantId: UUID
  entryId?: UUID
  blob: Blob
  mimeType: string
  capturedAt: IsoDateTime
  createdAt: IsoDateTime
  sortOrder: number
}
export interface CareEvent {
  lightOccurrence?: {
    startedAt: IsoDateTime
    scheduleId: UUID
    date: LocalDate
    source: 'auto' | 'confirm'
  }
  id: UUID
  plantId: UUID
  eventType: 'watering' | 'grow_light' | 'repotting' | 'fertilizing'
  occurredAt: IsoDateTime
  durationMinutes?: number
  memo?: string
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
}

export interface LightPreset {
  id: UUID
  plantId: UUID
  name: string
  durationMinutes: number
  createdAt: IsoDateTime
  updatedAt: IsoDateTime
}

/** Transient local session; completed care records keep their existing shape. */
export interface GrowLightTimer {
  id: 'grow-light'
  sessionId: UUID
  plantId: UUID
  startedAt: IsoDateTime
  status: 'running' | 'paused'
  runningSince?: IsoDateTime
  accumulatedMs: number
  revision: number
  updatedAt: IsoDateTime
}

export type CreateInput<T extends { id: UUID; createdAt: string }> = Omit<
  T,
  'id' | 'createdAt' | 'updatedAt'
> & { id?: UUID }
export type UpdateInput<T> = Partial<
  Omit<T, 'id' | 'plantId' | 'createdAt' | 'updatedAt'>
>

export type TimelineRecord =
  | { id: UUID; recordType: 'diary'; date: LocalDate; record: DiaryEntry }
  | { id: UUID; recordType: 'care_event'; date: LocalDate; record: CareEvent }
