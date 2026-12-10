import { useSyncExternalStore } from 'react'
import { IdentityService, SettingsService } from '@current-client-bindings/app'

// Badges are read in many places at once. A changed color tells them all to read again.
let version = 0
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

function changed() {
  version++
  listeners.forEach((listener) => listener())
}

export const useBadgeColorVersion = () => useSyncExternalStore(subscribe, () => version)

export const setBadgeColor = (name: string, email: string, color: string) =>
  IdentityService.SetIdentityColor(name, email, color).then(changed)

// key is the author's email, or their name without one.
export const resetBadgeColor = (key: string) => SettingsService.RemoveIdentityColorOverride(key).then(changed)
