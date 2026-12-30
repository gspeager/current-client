import Kbd from '../controls/Kbd'
import Modal from './Modal'
import ScrollCue from './ScrollCue'
import { SHORTCUT_GROUPS, shortcutLabel } from '../../lib/shortcuts'
import './ShortcutSheet.scss'

function ShortcutSheet({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="Keyboard shortcuts" onClose={onClose} className="shortcut-sheet-modal">
      <div className="shortcut-sheet" role="group" aria-label="Shortcuts" tabIndex={0}>
        {SHORTCUT_GROUPS.map((group) => (
          <section key={group.name} className="shortcut-sheet-group">
            <h3 className="shortcut-sheet-name">{group.name}</h3>
            <dl className="shortcut-sheet-list">
              {group.shortcuts.map(({ keys, also = [], label }) => (
                <div key={label} className="shortcut-sheet-row">
                  <dt>{label}</dt>
                  <dd>
                    {[keys, ...also].map((k) => (
                      <Kbd key={k}>{shortcutLabel(k)}</Kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <ScrollCue />
      </div>
    </Modal>
  )
}

export default ShortcutSheet
