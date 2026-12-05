import { act, cleanup, fireEvent, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GrowLightTimer } from '../../domain/models'
import { timerElapsedMs } from '../../domain/light-timer'
import { useTimerClock } from './useTimerClock'

const start = Date.parse('2026-11-08T00:00:00.250Z')
const running: GrowLightTimer = {
  id: 'grow-light',
  sessionId: 'a1787308-5be0-47d5-a983-baa8b4aee4bd',
  plantId: 'ad5ae809-b3c8-4ebe-940e-0be6ba3937a0',
  startedAt: new Date(start).toISOString(),
  updatedAt: new Date(start).toISOString(),
  runningSince: new Date(start).toISOString(),
  accumulatedMs: 0,
  revision: 1,
  status: 'running',
}
const seconds = (timer: GrowLightTimer, now: number) =>
  Math.floor(timerElapsedMs(timer, now) / 1000)
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(start)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('timer display clock', () => {
  it('starts at zero and updates on elapsed-second boundaries through 60 seconds', () => {
    const hook = renderHook(() => useTimerClock(running))
    expect(seconds(running, hook.result.current)).toBe(0)
    act(() => vi.advanceTimersByTime(999))
    expect(seconds(running, hook.result.current)).toBe(0)
    act(() => vi.advanceTimersByTime(1))
    expect(seconds(running, hook.result.current)).toBe(1)
    for (const target of [10, 30, 60]) {
      act(() =>
        vi.advanceTimersByTime(
          (target - seconds(running, hook.result.current)) * 1000,
        ),
      )
      expect(seconds(running, hook.result.current)).toBe(target)
    }
  })
  it('freezes when paused and schedules the next boundary from accumulated time after resume', () => {
    const paused = {
      ...running,
      status: 'paused' as const,
      runningSince: undefined,
      accumulatedMs: 1250,
    }
    const hook = renderHook(({ timer }) => useTimerClock(timer), {
      initialProps: { timer: paused as GrowLightTimer },
    })
    act(() => vi.advanceTimersByTime(6000))
    expect(seconds(paused, hook.result.current)).toBe(1)
    const resumed = {
      ...running,
      accumulatedMs: 1250,
      runningSince: new Date(Date.now()).toISOString(),
      revision: 3,
    }
    hook.rerender({ timer: resumed })
    act(() => vi.advanceTimersByTime(749))
    expect(seconds(resumed, hook.result.current)).toBe(1)
    act(() => vi.advanceTimersByTime(1))
    expect(seconds(resumed, hook.result.current)).toBe(2)
  })
  it('recalculates immediately on return after a delayed JS callback', () => {
    const hook = renderHook(() => useTimerClock(running))
    act(() => {
      vi.setSystemTime(start + 30345)
      fireEvent.focus(window)
    })
    expect(seconds(running, hook.result.current)).toBe(30)
    act(() => vi.advanceTimersByTime(655))
    expect(seconds(running, hook.result.current)).toBe(31)
  })
  it('uses actual time when a scheduled callback runs late', () => {
    let callback: (() => void) | undefined
    vi.spyOn(window, 'setTimeout').mockImplementation((handler) => {
      callback = handler as () => void
      return 1 as unknown as ReturnType<typeof setTimeout>
    })
    const hook = renderHook(() => useTimerClock(running))
    expect(callback).toBeDefined()
    act(() => {
      vi.setSystemTime(start + 10345)
      callback?.()
    })
    expect(seconds(running, hook.result.current)).toBe(10)
  })
  it('recalculates when a background page becomes visible', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get')
    visibility.mockReturnValue('hidden')
    const hook = renderHook(() => useTimerClock(running))
    act(() => vi.setSystemTime(start + 60050))
    visibility.mockReturnValue('visible')
    act(() => fireEvent(document, new Event('visibilitychange')))
    expect(seconds(running, hook.result.current)).toBe(60)
  })
})
