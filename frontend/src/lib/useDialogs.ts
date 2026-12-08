import { createContext, useContext, type ReactNode } from 'react'
import type { SignIn, SignInOptions } from './signIn'

export interface ConfirmOptions {
  title: string
  message: string
  // A command the message is about, shown over it in mono.
  command?: string
  // A folder the message is about, shown under it as a path.
  folder?: string
  confirmLabel: string
  cancelLabel?: string
  // Only something to acknowledge, with nothing to decline.
  noCancel?: boolean
  destructive?: boolean
}

export interface PromptOptions {
  title: string
  label: string
  confirmLabel: string
  initialValue?: string
  // Masks the input, for a token.
  secret?: boolean
  // Normalizes the typed value; when that changes it, the dialog shows the
  // result before it's confirmed.
  transform?: (value: string) => string
}

export interface Dialogs {
  confirm: (options: ConfirmOptions) => Promise<boolean>
  // Resolves with the trimmed (and transformed) value, or null when cancelled.
  prompt: (options: PromptOptions) => Promise<string | null>
  signIn: (options: SignInOptions) => Promise<SignIn | null>
  // A dialog of the caller's own, which answers through settle.
  show: <T>(render: (settle: (value: T) => void) => ReactNode) => Promise<T>
}

export const DialogContext = createContext<Dialogs | null>(null)

export function useDialogs(): Dialogs {
  const dialogs = useContext(DialogContext)
  if (!dialogs) throw new Error('useDialogs must be used inside DialogProvider')
  return dialogs
}
