import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PlatformService, RemoteService } from '@current-client-bindings/app'
import { describe, expect, it, vi } from 'vitest'
import { DialogProvider } from '../components/chrome/DialogProvider'
import { createChangeFor } from './createChange'
import { useDialogs } from './useDialogs'

function Create() {
  const { confirm } = useDialogs()
  return <button onClick={() => void createChangeFor(confirm, '/repo', 'secret')}>Create</button>
}

describe('createChangeFor', () => {
  it('says why there is no page for a branch kept local', async () => {
    vi.mocked(RemoteService.CreateChangeLink).mockRejectedValue(new Error('secret is kept local.'))
    render(
      <DialogProvider>
        <Create />
      </DialogProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText('secret is kept local.')).toBeInTheDocument()
    expect(PlatformService.OpenWebPage).not.toHaveBeenCalled()
  })
})
