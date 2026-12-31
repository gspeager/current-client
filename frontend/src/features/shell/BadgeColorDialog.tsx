import type { CurrentUserInfo } from '@current-client-bindings/app'
import DialogError from '../../components/chrome/DialogError'
import Modal from '../../components/chrome/Modal'
import ColorInput from '../../components/forms/ColorInput'
import IdentityBadge from '../../components/git/IdentityBadge'
import { resetBadgeColor, setBadgeColor } from '../../lib/identities'
import { PERSON_COLORS, personColors } from '../../lib/personColor'
import { useAction } from '../../lib/useAction'
import '../../components/chrome/dialog.scss'
import './BadgeColorDialog.scss'

// In the order of PERSON_COLORS.
const SWATCH_NAMES = ['Teal', 'Mauve', 'Blue', 'Amber', 'Violet', 'Olive', 'Sky']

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
          {PERSON_COLORS.map((color, i) => (
            <button
              key={color}
              type="button"
              className="badge-color-swatch"
              aria-label={SWATCH_NAMES[i]}
              title={SWATCH_NAMES[i]}
              aria-pressed={user.color === color}
              style={{ background: personColors(color).fill }}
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
