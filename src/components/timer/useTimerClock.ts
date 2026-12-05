import { useEffect, useState } from 'react'
import type { GrowLightTimer } from '../../domain/models'
import { timerElapsedMs } from '../../domain/light-timer'

export function useTimerClock(timer: GrowLightTimer | undefined) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    let timeout: number | undefined
    const refresh = () => {
      if (timeout !== undefined) window.clearTimeout(timeout)
      const current = Date.now()
      setNow(current)
      if (
        timer?.status === 'running' &&
        document.visibilityState === 'visible'
      ) {
        const elapsed = timerElapsedMs(timer, current)
        timeout = window.setTimeout(refresh, 1000 - (elapsed % 1000))
      }
    }
    refresh()
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      if (timeout !== undefined) window.clearTimeout(timeout)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [timer])
  return now
}
