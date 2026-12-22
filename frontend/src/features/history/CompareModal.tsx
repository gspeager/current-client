import { useState } from 'react'
import { CompareService, DiffService } from '@current-client-bindings/app'
import ChangedFilesBrowser from '../diff/ChangedFilesBrowser'
import RefSelect, { useRefGroups } from '../../components/git/RefSelect'
import { useAsyncData } from '../../lib/useAsyncData'
import DiffSheet from '../../components/chrome/DiffSheet'
import './CompareModal.scss'

interface CompareModalProps {
  repoPath: string
  initialFromRef: string
  initialToRef: string
  initialPath?: string
  onClose: () => void
}

function CompareModal({ repoPath, initialFromRef, initialToRef, initialPath, onClose }: CompareModalProps) {
  const [fromRef, setFromRef] = useState(initialFromRef)
  const [toRef, setToRef] = useState(initialToRef)

  const refGroups = useRefGroups(repoPath)
  const { data: files, error } = useAsyncData(
    () => CompareService.GetChangedFiles(repoPath, fromRef, toRef),
    [repoPath, fromRef, toRef],
  )

  return (
    <DiffSheet
      title="Compare"
      onClose={onClose}
      headerContent={
        <div className="compare-refs">
          <RefSelect groups={refGroups} value={fromRef} onChange={setFromRef} label="Compare from" />
          <span className="compare-refs-sep">…</span>
          <RefSelect groups={refGroups} value={toRef} onChange={setToRef} label="Compare to" />
        </div>
      }
    >
      <ChangedFilesBrowser
        key={`${fromRef}…${toRef}`}
        files={files}
        error={error}
        initialPath={initialPath}
        emptyHint="No differences between these refs."
        images={() => ({
          repoPath,
          before: { kind: 'commit', rev: fromRef },
          after: { kind: 'commit', rev: toRef },
        })}
        loadMoves={() => DiffService.GetMoves(repoPath, fromRef, toRef)}
        loadDiff={(file, force, ignoreWhitespace) =>
          file.origPath
            ? DiffService.GetRenameDiff(repoPath, file.origPath, file.path, fromRef, toRef, force, ignoreWhitespace)
            : DiffService.GetRefDiff(repoPath, file.path, fromRef, toRef, force, ignoreWhitespace)
        }
      />
    </DiffSheet>
  )
}

export default CompareModal
