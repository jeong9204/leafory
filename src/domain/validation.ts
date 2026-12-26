import { RepositoryError } from './errors'
import type {
  CareEvent,
  DiaryEntry,
  DiaryPhoto,
  Plant,
  LightPreset,
  WateringSchedule,
  LightSchedule,
} from './models'

export function invalid(message: string): never {
  throw new RepositoryError('VALIDATION', message)
}
export function validateUuid(
  value: unknown,
  field = 'id',
): asserts value is string {
  if (
    typeof value !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
    invalid(`${field}: UUID가 필요합니다.`)
}
export function validateDate(
  value: unknown,
  field = 'date',
): asserts value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    invalid(`${field}: YYYY-MM-DD 날짜가 필요합니다.`)
  const parsed = new Date(`${value}T00:00:00.000Z`)
  if (
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  )
    invalid(`${field}: 존재하지 않는 날짜입니다.`)
}
export function validateInstant(
  value: unknown,
  field: string,
): asserts value is string {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(
      value,
    )
  )
    invalid(`${field}: 시간대가 포함된 ISO datetime이 필요합니다.`)
  validateDate(value.slice(0, 10), field)
  const [h, m, s] = value.slice(11, 19).split(':').map(Number)
  const offset = /([+-])(\d{2}):(\d{2})$/.exec(value)
  if (
    h > 23 ||
    m > 59 ||
    s > 59 ||
    (offset && (+offset[2] > 23 || +offset[3] > 59)) ||
    !Number.isFinite(Date.parse(value))
  )
    invalid(`${field}: 올바르지 않은 시각입니다.`)
}
function text(value: unknown, field: string, required = false) {
  if (value === undefined && !required) return
  if (typeof value !== 'string' || (required && !value.trim()))
    invalid(
      `${field}: ${required ? '비어 있지 않은 ' : ''}문자열이 필요합니다.`,
    )
}
function optionalUuid(value: unknown, field: string) {
  if (value !== undefined) validateUuid(value, field)
}
function timestamps(value: {
  id: string
  createdAt: string
  updatedAt?: string
}) {
  validateUuid(value.id)
  validateInstant(value.createdAt, 'createdAt')
  if (value.updatedAt !== undefined)
    validateInstant(value.updatedAt, 'updatedAt')
}
export function validateSchedule(value: WateringSchedule) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    invalid('물주기 설정을 확인해 주세요.')
  if (
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.time) ||
    typeof value.time !== 'string'
  )
    invalid('확인 시각을 입력해 주세요.')
  if (value.mode === 'manual') {
    if (!Number.isInteger(value.days) || value.days < 1 || value.days > 365)
      invalid('물주기 주기는 1~365일 사이의 정수로 입력해 주세요.')
  } else if (value.mode !== 'recommended' || 'days' in value)
    invalid('물주기 설정 방식을 확인해 주세요.')
  const allowed = ['mode', 'time', 'days', 'exception']
  if (Object.keys(value).some((k) => !allowed.includes(k)))
    invalid('알 수 없는 물주기 설정이에요.')
  const e = value.exception
  if (e === undefined) return
  if (
    !e ||
    typeof e !== 'object' ||
    Array.isArray(e) ||
    Object.keys(e).some(
      (k) => !['kind', 'eventId', 'occurredAt', 'date', 'reason'].includes(k),
    ) ||
    !['skip', 'snooze'].includes(e.kind)
  )
    invalid('물주기 일정이 올바르지 않아요.')
  validateUuid(e.eventId)
  validateInstant(e.occurredAt, '물주기 기준 시각')
  validateDate(e.date)
  if (
    e.reason !== undefined &&
    (e.kind !== 'snooze' ||
      typeof e.reason !== 'string' ||
      !e.reason.trim() ||
      e.reason.length > 200)
  )
    invalid('미루기 사유를 200자 이내로 입력해 주세요.')
}

export function validateLightSchedule(s: LightSchedule) {
  if (
    !s ||
    typeof s !== 'object' ||
    Array.isArray(s) ||
    Object.keys(s).some(
      (k) =>
        ![
          'id',
          'name',
          'enabled',
          'start',
          'end',
          'weekdays',
          'mode',
          'memo',
          'from',
          'pausedThrough',
          'skipDate',
          'reviewThrough',
        ].includes(k),
    )
  )
    invalid('식물등 반복 설정을 확인해 주세요.')
  validateUuid(s.id)
  text(s.name, '일정 이름', true)
  text(s.memo, '일정 메모')
  if (s.name.length > 80 || (s.memo?.length ?? 0) > 3000)
    invalid('이름은 80자, 메모는 3,000자 이내로 입력해 주세요.')
  if (
    typeof s.enabled !== 'boolean' ||
    typeof s.mode !== 'string' ||
    !['manual', 'confirm', 'auto'].includes(s.mode)
  )
    invalid('기록 방식을 확인해 주세요.')
  for (const t of [s.start, s.end])
    if (typeof t !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t))
      invalid('시작과 종료 시각을 입력해 주세요.')
  if (s.start === s.end) invalid('시작과 종료 시각을 다르게 설정해 주세요.')
  if (
    !Array.isArray(s.weekdays) ||
    !s.weekdays.length ||
    s.weekdays.some((day) => !Number.isInteger(day) || day < 0 || day > 6) ||
    new Set(s.weekdays).size !== s.weekdays.length
  )
    invalid('반복 요일을 선택해 주세요.')
  validateDate(s.from)
  for (const d of [s.skipDate, s.pausedThrough, s.reviewThrough])
    if (d !== undefined) validateDate(d)
}
export function validatePlant(value: Plant) {
  if (value.lightSchedule !== undefined)
    validateLightSchedule(value.lightSchedule)
  timestamps(value)
  if (value.wateringSchedule !== undefined)
    validateSchedule(value.wateringSchedule)
  text(value.name, 'name', true)
  text(value.species, 'species')
  text(value.memo, 'memo')
  if (!['healthy', 'observing', 'concern'].includes(value.status))
    invalid('status: 허용되지 않은 상태입니다.')
  if (value.acquiredAt !== undefined)
    validateDate(value.acquiredAt, 'acquiredAt')
  optionalUuid(value.coverPhotoId, 'coverPhotoId')
}
export function validateDiary(value: DiaryEntry) {
  timestamps(value)
  validateUuid(value.plantId, 'plantId')
  validateDate(value.entryDate, 'entryDate')
  if (!['good', 'normal', 'concern'].includes(value.condition))
    invalid('condition: 허용되지 않은 상태입니다.')
  text(value.title, 'title')
  text(value.content, 'content')
}
export function validatePhoto(value: DiaryPhoto) {
  timestamps(value)
  validateUuid(value.plantId, 'plantId')
  optionalUuid(value.entryId, 'entryId')
  validateInstant(value.capturedAt, 'capturedAt')
  if (!(value.blob instanceof Blob) || value.blob.size === 0)
    invalid('blob: 비어 있지 않은 이미지 Blob이 필요합니다.')
  if (
    typeof value.mimeType !== 'string' ||
    !/^image\/[a-z0-9.+-]+$/i.test(value.mimeType) ||
    value.blob.type.toLowerCase() !== value.mimeType.toLowerCase()
  )
    invalid('mimeType: 이미지 Blob의 MIME type과 일치해야 합니다.')
  if (!Number.isSafeInteger(value.sortOrder) || value.sortOrder < 0)
    invalid('sortOrder: 0 이상의 정수가 필요합니다.')
}
export function validateLightPreset(value: LightPreset) {
  timestamps(value)
  validateInstant(value.updatedAt, 'updatedAt')
  validateUuid(value.plantId, 'plantId')
  text(value.name, 'name', true)
  if (value.name.length > 80) invalid('name: 80자 이하여야 합니다.')
  if (
    !Number.isSafeInteger(value.durationMinutes) ||
    value.durationMinutes <= 0
  )
    invalid('durationMinutes: 양의 정수(분)가 필요합니다.')
}
export function validateCareEvent(value: CareEvent) {
  const source = value.lightOccurrence
  if (source !== undefined) {
    if (
      !source ||
      typeof source !== 'object' ||
      Array.isArray(source) ||
      Object.keys(source).some(
        (k) => !['startedAt', 'scheduleId', 'date', 'source'].includes(k),
      ) ||
      value.eventType !== 'grow_light' ||
      typeof source.source !== 'string' ||
      !['auto', 'confirm'].includes(source.source)
    )
      invalid('식물등 반복 기록 정보가 올바르지 않아요.')
    validateInstant(source.startedAt, '식물등 반복 시작')
    const span = Date.parse(value.occurredAt) - Date.parse(source.startedAt)
    if (
      !Number.isFinite(span) ||
      span <= 0 ||
      span < (value.durationMinutes ?? 0) * 60000
    )
      invalid('식물등 반복 기록의 시간 범위가 올바르지 않아요.')
    validateUuid(source.scheduleId)
    validateDate(source.date)
  }
  timestamps(value)
  validateUuid(value.plantId, 'plantId')
  validateInstant(value.occurredAt, 'occurredAt')
  text(value.memo, 'memo')
  if (
    !['watering', 'grow_light', 'repotting', 'fertilizing'].includes(
      value.eventType,
    )
  )
    invalid('eventType: 허용되지 않은 이벤트입니다.')
  if (value.eventType === 'grow_light' || value.durationMinutes !== undefined) {
    if (
      !Number.isSafeInteger(value.durationMinutes) ||
      value.durationMinutes! <= 0
    )
      invalid('durationMinutes: 양의 정수(분)가 필요합니다.')
  }
}
