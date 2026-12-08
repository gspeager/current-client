import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IdentityService } from '@current-client-bindings/app'
import { DialogContext, type Dialogs } from '../../lib/useDialogs'
import IdentityRuleSettings from './IdentityRuleSettings'

const rule = {
  pattern: 'gitlab.acme.example',
  name: 'Me at Acme',
  email: 'me@acme.example',
  written: false,
  repos: ['/r/app'],
}

function renderRules(confirm = vi.fn().mockResolvedValue(true)) {
  render(
    <DialogContext.Provider value={{ confirm } as unknown as Dialogs}>
      <IdentityRuleSettings repoPaths={['/r/app', '/r/own']} />
    </DialogContext.Provider>,
  )
  return confirm
}

describe('IdentityRuleSettings', () => {
  it('lists each rule with the open repositories it matches, and adds one', async () => {
    vi.mocked(IdentityService.IdentityRules).mockResolvedValue({ rules: [rule], gitIncludes: true })
    vi.mocked(IdentityService.AddIdentityRule).mockResolvedValue()
    renderRules()

    expect(await screen.findByText('gitlab.acme.example')).toBeInTheDocument()
    expect(screen.getByText(/Matches app\./)).toBeInTheDocument()

    await userEvent.type(screen.getByRole('textbox', { name: 'Remote' }), 'github.com/acme/*')
    await userEvent.type(screen.getByRole('textbox', { name: 'Rule email' }), 'me@acme.example')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(IdentityService.AddIdentityRule).toHaveBeenCalledWith({
      pattern: 'github.com/acme/*',
      name: '',
      email: 'me@acme.example',
    })
  })

  it('shows the lines before writing a rule to Git', async () => {
    vi.mocked(IdentityService.IdentityRules).mockResolvedValue({ rules: [rule], gitIncludes: true })
    vi.mocked(IdentityService.IdentityRuleLines).mockResolvedValue(
      '[includeIf "hasconfig:remote.*.url:*://gitlab.acme.example/**"]',
    )
    vi.mocked(IdentityService.WriteIdentityRule).mockResolvedValue()
    const confirm = renderRules()

    await userEvent.click(await screen.findByRole('button', { name: 'Write gitlab.acme.example to Git…' }))
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ command: expect.stringContaining('hasconfig:remote') }),
    )
    expect(IdentityService.WriteIdentityRule).toHaveBeenCalledWith('gitlab.acme.example')
  })

  it('offers no write on a Git without hasconfig', async () => {
    vi.mocked(IdentityService.IdentityRules).mockResolvedValue({ rules: [rule], gitIncludes: false })
    renderRules()
    expect(await screen.findByRole('button', { name: 'Write gitlab.acme.example to Git…' })).toBeDisabled()
    expect(screen.getByText(/needs Git 2.36 or later/)).toBeInTheDocument()
  })
})
