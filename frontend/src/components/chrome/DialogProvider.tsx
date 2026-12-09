import { Fragment, useEffect, useRef, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { restoreFocus } from '../../lib/panes'
import * as AlertDialog from '@radix-ui/react-alert-dialog'
import { useCurrentClientRoot } from '../../lib/currentClientRoot'
import PathText from '../git/PathText'
import { DialogContext, type ConfirmOptions, type Dialogs, type PromptOptions } from '../../lib/useDialogs'
import type { SignIn, SignInOptions } from '../../lib/signIn'
import Modal from './Modal'
import SignInDialog from './SignInDialog'
import DialogActions from './DialogActions'
import './dialog.scss'

type Request = { id: number } & (
  | { kind: 'confirm'; options: ConfirmOptions; resolve: (confirmed: boolean) => void }
  | { kind: 'prompt'; options: PromptOptions; resolve: (value: string | null) => void }
  | { kind: 'signIn'; options: SignInOptions; resolve: (value: SignIn | null) => void }
  | { kind: 'custom'; render: (settle: (value: unknown) => void) => ReactNode; resolve: (value: unknown) => void }
)

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

let nextRequest = 0

function ConfirmDialog({ options, onSettle }: { options: ConfirmOptions; onSettle: (confirmed: boolean) => void }) {
  const { element } = useCurrentClientRoot()
  const opener = useRef(document.activeElement)
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && onSettle(false)}>
      <AlertDialog.Portal container={element}>
        <AlertDialog.Overlay className="modal-overlay modal-overlay-center">
          <AlertDialog.Content
            className="modal-panel dialog-panel"
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              restoreFocus(opener.current)
            }}
          >
            <div className="modal-header">
              <AlertDialog.Title className="modal-title">{options.title}</AlertDialog.Title>
            </div>
            <div className="dialog-body">
              {options.command && <p className="dialog-message dialog-result dialog-command">{options.command}</p>}
              <AlertDialog.Description className="dialog-message">{options.message}</AlertDialog.Description>
              {options.folder && (
                <p className="dialog-message dialog-folder">
                  In <PathText path={options.folder} className="dialog-result" />
                </p>
              )}
              <div className="dialog-actions">
                {!options.noCancel && (
                  <AlertDialog.Cancel className="dialog-button">{options.cancelLabel ?? 'Cancel'}</AlertDialog.Cancel>
                )}
                <AlertDialog.Action
                  className={`dialog-button ${options.destructive ? 'dialog-button-destructive' : 'dialog-button-primary'}`}
                  onClick={() => onSettle(true)}
                >
                  {options.confirmLabel}
                </AlertDialog.Action>
              </div>
            </div>
          </AlertDialog.Content>
        </AlertDialog.Overlay>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}

function PromptDialog({ options, onSettle }: { options: PromptOptions; onSettle: (value: string | null) => void }) {
  const [value, setValue] = useState(options.initialValue ?? '')
  const trimmed = value.trim()
  const result = options.transform ? options.transform(trimmed) : trimmed
  const canSubmit = result !== '' && result !== options.initialValue

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (canSubmit) onSettle(result)
  }

  return (
    <Modal title={options.title} onClose={() => onSettle(null)} className="dialog-panel">
      <form className="dialog-body" onSubmit={submit}>
        <label className="dialog-field">
          <span className="dialog-message">{options.label}</span>
          <input
            className="dialog-input"
            type={options.secret ? 'password' : 'text'}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            autoFocus
          />
        </label>
        {result !== '' && result !== trimmed && (
          <p className="dialog-message" role="status">
            Will be saved as <span className="dialog-result">{result}</span>
          </p>
        )}
        <DialogActions onCancel={() => onSettle(null)} disabled={!canSubmit}>
          {options.confirmLabel}
        </DialogActions>
      </form>
    </Modal>
  )
}

interface DialogProviderProps {
  children: ReactNode
  // Told when a question waits because Current Client is hidden, so a host app can show it.
  onNeedsAttention?: () => void
}

// A modal dialog in a hidden Current Client would still take the whole window's
// clicks and focus, so while hidden, questions wait, in turn, until it's shown.
export function DialogProvider({ children, onNeedsAttention }: DialogProviderProps) {
  const { active } = useCurrentClientRoot()
  const [requests, setRequests] = useState<Request[]>([])
  const request = active ? requests[0] : undefined
  // Each request gets its own id, so two dialogs in a row are two mounts.
  const ask = (next: DistributiveOmit<Request, 'id'>) =>
    setRequests((prev) => [...prev, { ...next, id: nextRequest++ } as Request])

  const dialogs = useMemo<Dialogs>(
    () => ({
      confirm: (options) => new Promise((resolve) => ask({ kind: 'confirm', options, resolve })),
      prompt: (options) => new Promise((resolve) => ask({ kind: 'prompt', options, resolve })),
      signIn: (options) => new Promise((resolve) => ask({ kind: 'signIn', options, resolve })),
      show: <T,>(render: (settle: (value: T) => void) => ReactNode) =>
        new Promise<T>((resolve) => ask({ kind: 'custom', render, resolve: resolve as (value: unknown) => void })),
    }),
    [],
  )

  const waiting = !active && requests.length > 0
  const attention = useRef(onNeedsAttention)
  attention.current = onNeedsAttention
  useEffect(() => {
    if (waiting) attention.current?.()
  }, [waiting, requests.length])

  const settle =
    <T,>(resolve: (value: T) => void) =>
    (value: T) => {
      resolve(value)
      setRequests((prev) => prev.slice(1))
    }

  return (
    <DialogContext.Provider value={dialogs}>
      {children}
      {request?.kind === 'confirm' && (
        <ConfirmDialog key={request.id} options={request.options} onSettle={settle(request.resolve)} />
      )}
      {request?.kind === 'prompt' && (
        <PromptDialog key={request.id} options={request.options} onSettle={settle(request.resolve)} />
      )}
      {request?.kind === 'signIn' && (
        <SignInDialog key={request.id} options={request.options} onSettle={settle(request.resolve)} />
      )}
      {request?.kind === 'custom' && <Fragment key={request.id}>{request.render(settle(request.resolve))}</Fragment>}
    </DialogContext.Provider>
  )
}
