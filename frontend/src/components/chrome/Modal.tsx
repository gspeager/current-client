import clsx from 'clsx'
import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type SyntheticEvent,
} from 'react'
import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useCurrentClientRoot } from '../../lib/currentClientRoot'
import { restoreFocus } from '../../lib/panes'
import './Modal.scss'

interface ModalProps {
  title: string
  onClose: () => void
  className: string
  // A sheet fills the window from one offset, whichever sheet it is.
  placement?: 'center' | 'top' | 'sheet'
  headerContent?: ReactNode
  hideHeader?: boolean
  // Appears at once, for a dialog opened to type into.
  instant?: boolean
  children: ReactNode
}

// Set where a view shows what is otherwise a dialog, such as a tab showing the
// worktree board: the next Modal down draws in place, and dialogs it opens are
// dialogs again.
export const ModalInPlace = createContext(false)

export const useModalInPlace = () => useContext(ModalInPlace)

// When a dialog last closed. One that takes its place doesn't dim the window over
// again.
let closedAt = -Infinity

function useReplacing() {
  const [replacing, setReplacing] = useState(false)
  useLayoutEffect(() => {
    if (performance.now() - closedAt < 50) setReplacing(true)
    return () => {
      closedAt = performance.now()
    }
  }, [])
  return replacing
}

// A dialog opened from inside a clickable row is portaled out of it in the
// DOM, but React still bubbles its events up the component tree.
const stopPropagation = (e: SyntheticEvent) => e.stopPropagation()

function Modal({
  title,
  onClose,
  className,
  placement = 'center',
  headerContent,
  hideHeader = false,
  instant = false,
  children,
}: ModalProps) {
  const { element } = useCurrentClientRoot()
  const opener = useRef(document.activeElement)
  const inPlace = useModalInPlace()
  const replacing = useReplacing()
  if (inPlace)
    return (
      <ModalInPlace.Provider value={false}>
        <section className={clsx('modal-in-place', className)} aria-label={title}>
          {headerContent && <div className="modal-in-place-header">{headerContent}</div>}
          {children}
        </section>
      </ModalInPlace.Provider>
    )
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Portal container={element}>
        <Dialog.Overlay
          className={clsx(
            'modal-overlay',
            `modal-overlay-${placement}`,
            instant ? 'modal-overlay-instant' : replacing && 'modal-overlay-replacing',
          )}
          onClick={stopPropagation}
          onContextMenu={stopPropagation}
        >
          <Dialog.Content
            className={clsx('modal-panel', className)}
            aria-describedby={undefined}
            onOpenAutoFocus={(e) => {
              // The first real control, rather than the header's Close.
              const first = (e.currentTarget as HTMLElement).querySelector<HTMLElement>(
                '[autofocus], input:not([type=hidden]), textarea, select, .modal-body button, button:not(.modal-close, [tabindex="-1"])',
              )
              if (first) {
                e.preventDefault()
                // A dialog opens at its top, even where its first control is further down.
                first.focus({ preventScroll: true })
              }
            }}
            onEscapeKeyDown={(e) => {
              if ((e.target as HTMLElement).closest('[data-takes-escape]')) e.preventDefault()
            }}
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              // What closed it may have opened something that has the focus by now.
              if (!document.activeElement || document.activeElement === document.body) restoreFocus(opener.current)
            }}
          >
            {hideHeader ? (
              <Dialog.Title className="modal-hidden-title">{title}</Dialog.Title>
            ) : (
              <div className="modal-header">
                <Dialog.Title className="modal-title">{title}</Dialog.Title>
                {headerContent}
                <Dialog.Close className="modal-close" aria-label="Close" title="Close">
                  <X size={16} strokeWidth={1.75} />
                </Dialog.Close>
              </div>
            )}
            {children}
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export default Modal
