import type { Block, Report } from '@current-client-bindings/core/moved'
import PathText from '../../components/git/PathText'
import { plural } from '../../lib/plural'
import { movedText } from '../diff/moves'
import OverviewSection from './OverviewSection'
import './SecondLook.scss'

const MOST_PAIRS = 20

interface MovedCodeProps {
  report: Report | null
  error: string | null
  whole?: boolean
  listed: (path: string) => boolean
  onOpen: (block: Block) => void
}

// What moved between each two files, the most first. Opening one goes to where its
// first block is now.
function MovedCode({ report, error, whole, listed, onOpen }: MovedCodeProps) {
  if (error) {
    return (
      <OverviewSection title="Moved code" summary="Could not read" whole={whole} open>
        <p className="changed-files-browser-error">{error}</p>
      </OverviewSection>
    )
  }
  if (!report || report.blocks.length === 0) return null
  const pairs = new Map<string, { block: Block; moved: number; changed: number }>()
  for (const block of report.blocks) {
    const key = `${block.from.path}\n${block.to.path}`
    const pair = pairs.get(key) ?? { block, moved: 0, changed: 0 }
    pairs.set(key, { block: pair.block, moved: pair.moved + block.moved, changed: pair.changed + block.changed })
  }
  const ranked = [...pairs.values()].sort((a, b) => b.moved - a.moved)
  return (
    <OverviewSection title="Moved code" summary={movedText(report)} whole={whole} open={false}>
      <ul className="read-through-note-list">
        {ranked.slice(0, MOST_PAIRS).map(({ block, moved, changed }) => {
          const { from, to } = block
          const where = from.path === to.path ? `Within ${to.path}` : `${from.path} → ${to.path}`
          return (
            <li key={where}>
              <button
                type="button"
                className="second-look-finding"
                disabled={!listed(to.path)}
                onClick={() => onOpen(block)}
              >
                <PathText path={where} className="second-look-where" />
                <span className="second-look-rule">{movedText({ moved, changed })}</span>
              </button>
            </li>
          )
        })}
        {ranked.length > MOST_PAIRS && (
          <li className="second-look-left-out">{plural(ranked.length - MOST_PAIRS, 'more pair')} of files</li>
        )}
      </ul>
    </OverviewSection>
  )
}

export default MovedCode
