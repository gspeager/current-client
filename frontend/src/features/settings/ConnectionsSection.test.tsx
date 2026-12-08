import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PlatformService } from '@current-client-bindings/app'
import { SettingsSectionContext } from './SettingsRow'
import ConnectionsSection from './ConnectionsSection'

const at = '2026-12-08T10:00:00Z'

function renderIn(section: string) {
  return render(
    <SettingsSectionContext.Provider value={section}>
      <ConnectionsSection />
    </SettingsSectionContext.Provider>,
  )
}

describe('ConnectionsSection', () => {
  it('lists each connection with its destination and what started it, and copies them as text', async () => {
    vi.mocked(PlatformService.Connections).mockResolvedValue([
      {
        at,
        kind: 'git',
        destination: 'git@github.com:acme/app.git',
        action: 'git fetch --all',
        outcome: 'Done',
        automatic: true,
      },
      {
        at,
        kind: 'host',
        destination: 'api.github.com',
        action: 'GET /repos/acme/app/pulls',
        outcome: '200',
        automatic: false,
      },
    ])
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.assign(navigator, { clipboard: { writeText } })
    renderIn('Network')

    const rows = within(await screen.findByRole('table')).getAllByRole('row')
    expect(rows[1]).toHaveTextContent(/git@github\.com:acme\/app\.git.*git fetch --all.*Done.*Timer/)
    expect(rows[2]).toHaveTextContent(/api\.github\.com.*GET \/repos\/acme\/app\/pulls.*200.*Action/)

    await userEvent.click(screen.getByRole('button', { name: 'Copy as text' }))
    expect(writeText.mock.calls[0][0]).toMatch(
      /\tgit\tgit@github\.com:acme\/app\.git\tgit fetch --all\tDone\tTimer\n.*\thost\tapi\.github\.com\t/,
    )
  })

  it('asks for nothing while another section is shown', async () => {
    renderIn('Appearance')
    expect(await screen.findByText('Nothing contacted yet.')).toBeInTheDocument()
    expect(PlatformService.Connections).not.toHaveBeenCalled()
  })
})
