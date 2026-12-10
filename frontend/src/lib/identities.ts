import { useSyncExternalStore } from 'react'
import { IdentityService, SettingsService } from '@current-client-bindings/app'

// Identities and badge colors are read in many places at once. A change tells them all to read again.
let version = 0
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function identityChanged() {
  version++
  listeners.forEach((listener) => listener())
}

export const useIdentityVersion = () => useSyncExternalStore(subscribe, () => version)

export const setBadgeColor = (name: string, email: string, color: string) =>
  IdentityService.SetIdentityColor(name, email, color).then(identityChanged)

// key is the author's email, or their name without one.
export const resetBadgeColor = (key: string) => SettingsService.RemoveIdentityColorOverride(key).then(identityChanged)
