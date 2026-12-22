import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BranchService, RemoteService } from '@current-client-bindings/app'
import { describe, expect, it, vi } from 'vitest'
import { DialogProvider } from '../components/chrome/DialogProvider'
import { createChangeFor } from './createChange'
import { useDialogs } from './useDialogs'

function Create() {
  const { confirm } = useDialogs()
  return <button onClick={() => void createChangeFor(confirm, '/repo', 'secret')}>Create</button>
}

describe('createChangeFor', () => {
  it('says why when a branch kept local cannot be allowed', async () => {
    vi.mocked(BranchService.KeptLocalIn).mockResolvedValue(['secret'])
    vi.mocked(BranchService.SetKeepLocal).mockRejectedValue(new Error('could not lock config file'))
    render(
      <DialogProvider>
        <Create />
      </DialogProvider>,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Create' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Allow pushing' }))
    expect(await screen.findByText('could not lock config file')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Close' }))
    await act(async () => {})
    expect(RemoteService.CreateChangeLink).not.toHaveBeenCalled()
  })
})
