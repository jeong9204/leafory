import { useEffect } from 'react'
import { useRepositories } from '../app/repository-context'
import { registerDueLights } from '../app/light-schedule-service'

export function useRecurringLights() {
  const { repositories, invalidate } = useRepositories()
  useEffect(() => {
    let stopped = false
    let running = false
    const check = async () => {
      if (running || document.visibilityState === 'hidden') return
      running = true
      try {
        if ((await registerDueLights(repositories)) && !stopped) invalidate()
      } catch {
        // No cursor is advanced on failure. Retry at the next foreground check.
        if (!stopped) invalidate()
      } finally {
        running = false
      }
    }
    // Allow StrictMode to cancel its probe before starting a write.
    const startup = window.setTimeout(check, 0)
    const tick = window.setInterval(check, 60000)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      stopped = true
      window.clearTimeout(startup)
      window.clearInterval(tick)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [repositories, invalidate])
}
