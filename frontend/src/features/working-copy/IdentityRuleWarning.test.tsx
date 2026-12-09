import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { IdentityService } from '@current-client-bindings/app'
import IdentityRuleWarning from './IdentityRuleWarning'

describe('IdentityRuleWarning', () => {
  it('names the rule and the email the commit would carry, and fixes it in one click', async () => {
    vi.mocked(IdentityService.CommitIdentity).mockResolvedValue({
      pattern: 'gitlab.acme.example',
      name: '',
      email: 'me@acme.example',
      current: 'me@home.example',
    })
    vi.mocked(IdentityService.UseIdentityRule).mockResolvedValue()
    const onUsed = vi.fn()
    render(<IdentityRuleWarning repoPath="/r/app" onUsed={onUsed} />)

    expect(await screen.findByRole('status')).toHaveTextContent(
      'A remote matches gitlab.acme.example, which commits as me@acme.example. This commit would carry me@home.example.',
    )
    await userEvent.click(screen.getByRole('button', { name: 'Use me@acme.example' }))
    expect(IdentityService.UseIdentityRule).toHaveBeenCalledWith('/r/app', 'gitlab.acme.example')
    expect(onUsed).toHaveBeenCalled()
  })

  it('shows nothing when no rule applies', () => {
    vi.mocked(IdentityService.CommitIdentity).mockResolvedValue(null)
    const { container } = render(<IdentityRuleWarning repoPath="/r/app" onUsed={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })
})
