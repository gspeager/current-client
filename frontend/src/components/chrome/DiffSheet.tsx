import clsx from 'clsx'
import type { ReactNode } from 'react'
import Modal from './Modal'
import './DiffSheet.scss'

interface DiffSheetProps {
  title: string
  headerContent?: ReactNode
  // With nothing to browse, only as tall as what it says.
  compact?: boolean
  onClose: () => void
  children: ReactNode
}

// The one shape for browsing a set of changes: full height, a file list and a diff.
function DiffSheet({ title, headerContent, compact = false, onClose, children }: DiffSheetProps) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      className={clsx('diff-sheet', compact && 'diff-sheet-compact')}
      placement={compact ? 'top' : 'center'}
      headerContent={headerContent}
    >
      {children}
    </Modal>
  )
}

export default DiffSheet
