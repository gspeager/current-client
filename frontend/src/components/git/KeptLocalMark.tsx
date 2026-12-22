import { HardDrive } from 'lucide-react'
import { KEPT_LOCAL } from '../../lib/keepLocal'
import './KeptLocalMark.scss'

function KeptLocalMark() {
  return (
    <span className="kept-local-mark" role="img" aria-label={KEPT_LOCAL} title={KEPT_LOCAL}>
      <HardDrive size={12} strokeWidth={1.75} />
    </span>
  )
}

export default KeptLocalMark
