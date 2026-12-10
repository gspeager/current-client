import type { CurrentUserInfo } from '@current-client-bindings/app'
import DialogError from '../../components/chrome/DialogError'
import Modal from '../../components/chrome/Modal'
import ColorInput from '../../components/forms/ColorInput'
import IdentityBadge from '../../components/git/IdentityBadge'
import { resetBadgeColor, setBadgeColor } from '../../lib/badgeColors'
import { useAction } from '../../lib/useAction'
import '../../components/chrome/dialog.scss'
import './BadgeColorDialog.scss'

// core/identity's DefaultColor at every 30 degrees of hue, so all are readable under the initials.
const SWATCHES = [
  ['Red', '#dc7474'],
  ['Orange', '#dca874'],
  ['Yellow', '#dcdc74'],
  ['Lime', '#a8dc74'],
  ['Green', '#74dc74'],
  ['Mint', '#74dca8'],
  ['Cyan', '#74dcdc'],
  ['Sky', '#74a8dc'],
  ['Blue', '#7474dc'],
  ['Purple', '#a874dc'],
  ['Magenta', '#dc74dc'],
  ['Pink', '#dc74a8'],
]

interface BadgeColorDialogProps {
  user: CurrentUserInfo
  onClose: () => void
}

function BadgeColorDialog({ user, onClose }: BadgeColorDialogProps) {
  const { run, error } = useAction()
  const choose = (color: string) => void run(() => setBadgeColor(user.name, user.email, color))

  return (
    <Modal title="Badge color" onClose={onClose} className="dialog-panel">
      <div className="dialog-body">
        <div className="badge-color-user">
          <IdentityBadge identity={user} name={user.name} email={user.email} size={32} />
          <span className="badge-color-email">{user.email || user.name}</span>
        </div>
        <div className="badge-color-swatches" role="group" aria-label="Colors">
          {SWATCHES.map(([name, color]) => (
            <button
              key={color}
              type="button"
              className="badge-color-swatch"
              aria-label={name}
              title={name}
              aria-pressed={user.color === color}
              style={{ background: color }}
              onClick={() => choose(color)}
            />
          ))}
        </div>
        <p className="dialog-message">Saved on this computer only.</p>
        <DialogError>{error}</DialogError>
        <div className="dialog-actions badge-color-actions">
          <ColorInput color={user.color} onChange={choose} ariaLabel="Custom color">
            Custom
          </ColorInput>
          <button
            type="button"
            className="dialog-button"
            onClick={() => void run(() => resetBadgeColor(user.email || user.name))}
          >
            Reset
          </button>
          <button type="button" className="dialog-button dialog-button-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  )
}

export default BadgeColorDialog
