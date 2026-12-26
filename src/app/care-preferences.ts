import type { CareItem } from '../domain/care-reminders'

export const settingsKey = 'leafory.care.options.v1'
export const historyKey = 'leafory.care.shown.v1'
export const changeKey = 'leafory.care.revision'
export type CareOptions = { water: boolean; light: boolean; home: boolean }
export const defaults: CareOptions = { water: true, light: true, home: true }

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null')
  } catch {
    return null
  }
}
function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
export function readOptions(): CareOptions {
  const raw = read(settingsKey)
  if (!raw || typeof raw !== 'object') return defaults
  return {
    ...defaults,
    ...Object.fromEntries(
      Object.entries(raw).filter(
        ([k, v]) => Object.hasOwn(defaults, k) && typeof v === 'boolean',
      ),
    ),
  }
}
export function saveOptions(settings: CareOptions) {
  const ok = write(settingsKey, settings)
  if (ok) window.dispatchEvent(new Event(settingsKey))
  return ok
}
function readSeen() {
  const value = read(historyKey)
  return new Set<string>(
    Array.isArray(value) ? value.filter((x) => typeof x === 'string') : [],
  )
}
// Only occurrence keys go into this device's presentation history. Never record care here.
export function takeNewReminders(items: CareItem[], session: Set<string>) {
  const prefs = readOptions()
  const seen = readSeen()
  const active = new Set(items.map((i) => i.id))
  const due = items.filter(
    (i) =>
      i.notify &&
      prefs[i.kind === 'water' ? 'water' : 'light'] &&
      !seen.has(i.id) &&
      !session.has(i.id),
  )
  const retained = [...seen].filter((key) => active.has(key))
  if (due.length || retained.length !== seen.size) {
    due.forEach((i) => session.add(i.id))
    write(historyKey, [...retained, ...due.map((i) => i.id)])
  }
  return due
}
export function afterCareRestore() {
  try {
    localStorage.removeItem(historyKey)
  } catch {
    /* Device storage may be unavailable. */
  }
  window.dispatchEvent(new Event(historyKey))
}
