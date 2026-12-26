import { describe, expect, it } from 'vitest'
import type { CareEvent, WateringConfig } from './models'
import { shiftDate, wateringHistory, wateringPlan } from './watering'
import { validateSchedule } from './validation'
import { localDateKey } from './calendar'

const now = new Date(2026, 4, 22, 9)
function record(day: number, hour = 9, month = 4): CareEvent {
  const instant = new Date(2026, month, day, hour).toISOString()
  return {
    id: crypto.randomUUID(),
    plantId: 'synthetic',
    eventType: 'watering',
    occurredAt: instant,
    createdAt: instant,
    updatedAt: instant,
  }
}
const config: WateringConfig = { mode: 'manual', days: 5, time: '09:00' }

describe('물주기 간격과 기기 현지 날짜', () => {
  it('기록이 없는 경우 오늘을 기준일로 만들지 않는다', () => {
    expect(wateringPlan(wateringHistory([], now), config, now)).toMatchObject({
      status: 'inactive',
      due: false,
      date: undefined,
    })
  })
  it('같은 날은 한 번으로 세고 실제로 완료된 기록만 쓴다', () => {
    const events = [
      record(1),
      record(1, 19),
      record(6),
      record(22, 10),
      { ...record(10), eventType: 'fertilizing' as const },
      { ...record(20), occurredAt: 'broken' },
    ]
    expect(wateringHistory(events, now)).toMatchObject({
      recommendation: undefined,
      lastDate: '2026-05-06',
      sample: [5],
    })
    expect(wateringHistory([...events, record(12)], now).recommendation).toBe(6)
  })
  it('순서·극단값·1년 넘는 공백을 처리하고 근거를 남긴다', () => {
    const events = [
      record(3),
      record(18),
      record(13),
      record(8),
      record(1, 9, 0),
      record(1, 9, -18),
    ]
    expect(wateringHistory(events, now)).toMatchObject({
      sample: [5, 5, 5, 122],
      recommendation: 5,
      useSeason: false,
    })
  })
  it('현재 계절에 네 간격이 쌓이면 같은 계절의 중앙값을 쓴다', () => {
    expect(
      wateringHistory(
        [1, 4, 7, 10, 16].map((d) => record(d)),
        now,
      ),
    ).toMatchObject({
      recommendation: 3,
      useSeason: true,
      sample: [6, 3, 3, 3],
    })
  })
  it('로컬 자정, 희망 시각 도달, 지연과 비활성화를 구분한다', () => {
    const h = wateringHistory([record(17, 23)], now)
    expect(
      wateringPlan(h, config, new Date(2026, 4, 21, 23, 59)),
    ).toMatchObject({ status: 'upcoming', elapsed: 4 })
    expect(wateringPlan(h, config, new Date(2026, 4, 22, 0))).toMatchObject({
      status: 'today',
      elapsed: 5,
      due: false,
    })
    expect(wateringPlan(h, config, now)).toMatchObject({
      date: localDateKey(now),
      due: true,
      next: now,
    })
    expect(wateringPlan(h, config, new Date(2026, 4, 23))).toMatchObject({
      status: 'overdue',
      due: true,
    })
    expect(wateringPlan(h, undefined, now).date).toBeUndefined()
  })
  it('윤년과 연도 경계 및 일광절약 전환에서도 달력 날짜를 더한다', () => {
    expect(shiftDate('2024-02-28', 1)).toBe('2024-02-29')
    expect(shiftDate('2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftDate('2026-03-07', 2)).toBe('2026-03-09')
  })
  it.each([0, -1, 1.5, 366, NaN])(
    '잘못된 직접 입력 %s일을 거절한다',
    (days) => {
      expect(() => validateSchedule({ ...config, days })).toThrow()
    },
  )
  it.each(['24:00', '1:00', '12:60', ''])(
    '잘못된 시각 %s을 거절한다',
    (time) => {
      expect(() => validateSchedule({ ...config, time })).toThrow()
    },
  )
})
