import { useState, useEffect } from 'react'
import {
  settingsKey,
  readOptions,
  saveOptions,
} from '../../app/care-preferences'
import type { CareOptions } from '../../app/care-preferences'
import './care.css'

const labels: Record<keyof CareOptions, string> = {
  water: '물주기 알림 팝업',
  light: '식물등 알림 팝업',
  home: '홈 관리 목록 표시',
}
export function CareSettings() {
  const [options, setOptions] = useState(readOptions)
  const [error, setError] = useState(false)
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === settingsKey) setOptions(readOptions())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])
  return (
    <section className="care-settings surface" aria-label="관리 알림 설정">
      <h2>관리 알림</h2>
      <p>
        앱을 열거나 다시 돌아왔을 때 확인해요. 앱이 닫혀 있을 때는 알림이 오지
        않아요.
      </p>
      {(Object.keys(labels) as (keyof CareOptions)[]).map((k) => (
        <label key={k}>
          {labels[k]}
          <input
            type="checkbox"
            role="switch"
            checked={options[k]}
            onChange={(e) => {
              const value = { ...options, [k]: e.target.checked }
              const ok = saveOptions(value)
              if (ok) setOptions(value)
              setError(!ok)
            }}
          />
        </label>
      ))}
      <p>이 기기의 표시만 바뀌어요. 식물별 일정과 관리 기록은 유지돼요.</p>
      {error && (
        <p role="alert">설정을 저장하지 못했어요. 저장 공간을 확인해 주세요.</p>
      )}
    </section>
  )
}
