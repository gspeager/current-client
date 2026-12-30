import type { ReactNode } from 'react'
import { act, renderHook, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  BranchService,
  type BranchStatusInfo,
  PushResult,
  PushWarning,
  RemoteService,
} from '@current-client-bindings/app'
import { DialogProvider } from '../../components/chrome/DialogProvider'
import { DIVERGED, useRemoteSync } from './useRemoteSync'
import { REPO } from '../../test/factories'

const OTHER_REPO = '/repos/site'
const NEEDS_CREDENTIALS =
  'This remote needs credentials. Set up a credential helper, such as Git Credential Manager, for it.'
const AUTH_FAILED = 'Authentication failed. Check the credentials Git uses for this remote.'

function wrapper({ children }: { children: ReactNode }) {
  return <DialogProvider>{children}</DialogProvider>
}

// A push that stays in flight until cancelled, like a Wails CancellablePromise.
function pendingPush() {
  let reject: (err: Error) => void = () => {}
  const promise = new Promise<PushResult>((_, r) => {
    reject = r
  }) as Promise<PushResult> & { cancel: () => Promise<void> }
  const cancel = vi.fn(() => {
    const err = new Error('cancelled')
    err.name = 'CancelError'
    reject(err)
    return Promise.resolve()
  })
  promise.cancel = cancel
  return { promise, cancel }
}

function preview(show: boolean, over: Record<string, unknown> = {}, secrets: Record<string, unknown> = {}) {
  return {
    show,
    secrets: { found: [], count: 0, commitsNotRead: false },
    pushedSecrets: { found: [], count: 0, commitsNotRead: false },
    graph: [],
    ...secrets,
    preview: {
      remote: 'origin',
      address: 'git@example.com:acme/app.git',
      branch: 'main',
      remoteBranch: 'main',
      newBranch: false,
      force: false,
      commits: [],
      commitCount: 0,
      files: [],
      fileCount: 0,
      largest: [],
      tags: [],
      prePush: [],
      callouts: [],
      followTags: false,
      partial: false,
      dropped: [],
      droppedCount: 0,
      base: [],
      remoteTip: '',
      trackedAt: null,
      ...over,
    },
  } as never
}

describe('useRemoteSync', () => {
  beforeEach(() => {
    vi.mocked(RemoteService.PreviewPush).mockResolvedValue(preview(false))
  })

  it.each([
    ['push', 'Push', 'Push', ['push', '', []]],
    ['pushSetUpstream', 'PushSetUpstream', 'Push', ['branches', '', ['main']]],
    ['forcePush', 'ForcePush', 'Force-push', ['branches', '', ['main']]],
    ['pushTags', 'PushTags', 'Push tags', ['tags', 'origin', ['']]],
  ] as const)(
    '%s offers to allow a branch kept local, and sends nothing until then',
    async (action, method, confirm, asked) => {
      vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({
        current: 'main',
        upstream: 'origin/main',
      } as BranchStatusInfo)
      vi.mocked(RemoteService.List).mockResolvedValue([{ name: 'origin', fetchUrl: '', pushUrl: '' }])
      vi.mocked(RemoteService.PushWarning).mockResolvedValue(null)
      vi.mocked(RemoteService[method]).mockResolvedValue(new PushResult() as never)
      vi.mocked(RemoteService.PreviewPush).mockResolvedValue(preview(true, {}))
      vi.mocked(BranchService.KeptLocalIn).mockResolvedValue(['secret'])
      vi.mocked(BranchService.SetKeepLocal).mockResolvedValue()
      const { result } = renderHook(() => useRemoteSync(REPO, vi.fn()), { wrapper })

      act(() => void result.current[action]())
      await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
      expect(BranchService.KeptLocalIn).toHaveBeenCalledWith(REPO, ...asked)
      expect(RemoteService.PreviewPush).not.toHaveBeenCalled()

      act(() => void result.current[action]())
      await userEvent.click(await screen.findByRole('button', { name: 'Allow pushing' }))
      await screen.findByText('origin/main')
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      await act(async () => {})
      expect(BranchService.SetKeepLocal).not.toHaveBeenCalled()

      act(() => void result.current[action]())
      await userEvent.click(await screen.findByRole('button', { name: 'Allow pushing' }))
      await userEvent.click(await screen.findByRole('button', { name: confirm }))
      await vi.waitFor(() => expect(RemoteService[method]).toHaveBeenCalledOnce())
      expect(BranchService.SetKeepLocal).toHaveBeenCalledExactlyOnceWith(REPO, 'secret', false)

      vi.mocked(RemoteService[method]).mockRejectedValueOnce(new Error('The remote rejected it.'))
      act(() => void result.current[action]())
      await userEvent.click(await screen.findByRole('button', { name: 'Allow pushing' }))
      await userEvent.click(await screen.findByRole('button', { name: confirm }))
      await vi.waitFor(() => expect(result.current.pushOp.error).toBe('The remote rejected it.'))
      expect(BranchService.SetKeepLocal).toHaveBeenLastCalledWith(REPO, 'secret', true)
    },
  )

  it('cancels the push of a branch kept local, and keeps it local again', async () => {
    vi.mocked(BranchService.KeptLocalIn).mockResolvedValue(['secret'])
    vi.mocked(BranchService.SetKeepLocal).mockResolvedValue()
    const { promise, cancel } = pendingPush()
    vi.mocked(RemoteService.Push).mockReturnValue(promise as never)
    const { result } = renderHook(() => useRemoteSync(REPO, vi.fn()), { wrapper })
    act(() => void result.current.push())
    await userEvent.click(await screen.findByRole('button', { name: 'Allow pushing' }))
    await vi.waitFor(() => expect(RemoteService.Push).toHaveBeenCalled())
    act(() => result.current.pushOp.cancel())
    await vi.waitFor(() => expect(result.current.pushOp.running).toBe(false))
    expect(cancel).toHaveBeenCalled()
    expect(result.current.pushOp.error).toBeNull()
    expect(BranchService.SetKeepLocal).toHaveBeenLastCalledWith(REPO, 'secret', true)
  })

  it('sends nothing when cancelled before the push of a branch kept local starts', async () => {
    vi.mocked(BranchService.KeptLocalIn).mockResolvedValue(['secret'])
    let markOff: () => void = () => {}
    vi.mocked(BranchService.SetKeepLocal)
      .mockResolvedValue()
      .mockReturnValueOnce(new Promise<void>((resolve) => (markOff = resolve)) as never)
    const { result } = renderHook(() => useRemoteSync(REPO, vi.fn()), { wrapper })
    act(() => void result.current.push())
    await userEvent.click(await screen.findByRole('button', { name: 'Allow pushing' }))
    await vi.waitFor(() => expect(result.current.pushOp.running).toBe(true))
    act(() => result.current.pushOp.cancel())
    await act(async () => markOff())
    await vi.waitFor(() => expect(result.current.pushOp.running).toBe(false))
    expect(RemoteService.Push).not.toHaveBeenCalled()
    expect(result.current.pushOp.error).toBeNull()
    expect(BranchService.SetKeepLocal).toHaveBeenLastCalledWith(REPO, 'secret', true)
  })

  it('keeps the other branches local again when one cannot be, and says which', async () => {
    vi.mocked(BranchService.KeptLocalIn).mockResolvedValue(['secret', 'other'])
    vi.mocked(BranchService.SetKeepLocal).mockImplementation(((_repo: string, name: string, on: boolean) =>
      on && name === 'secret' ? Promise.reject(new Error('could not lock config file')) : Promise.resolve()) as never)
    vi.mocked(RemoteService.Push).mockRejectedValue(new Error('The remote rejected it.'))
    const { result } = renderHook(() => useRemoteSync(REPO, vi.fn()), { wrapper })
    act(() => void result.current.push())
    await userEvent.click(await screen.findByRole('button', { name: 'Allow pushing' }))
    await vi.waitFor(() =>
      expect(result.current.pushOp.error).toBe('Could not keep secret local again. The remote rejected it.'),
    )
    expect(BranchService.SetKeepLocal).toHaveBeenLastCalledWith(REPO, 'other', true)
  })

  it('says only why, when a branch stayed local because its mark could not come off', async () => {
    vi.mocked(BranchService.KeptLocalIn).mockResolvedValue(['secret'])
    vi.mocked(BranchService.SetKeepLocal).mockRejectedValue(new Error('could not lock config file'))
    const { result } = renderHook(() => useRemoteSync(REPO, vi.fn()), { wrapper })
    act(() => void result.current.push())
    await userEvent.click(await screen.findByRole('button', { name: 'Allow pushing' }))
    await vi.waitFor(() => expect(result.current.pushOp.error).toBe('could not lock config file'))
    expect(RemoteService.Push).not.toHaveBeenCalled()
  })

  it('shows what a push sends before pushing it, and pushes nothing on cancel', async () => {
    vi.mocked(RemoteService.PreviewPush).mockResolvedValue(
      preview(true, {
        commits: [
          {
            sha: 'a1b2c3d4e5',
            parents: ['0ld7ip'],
            subject: 'Add coupons',
            authorName: 'Ada',
            authorEmail: 'ada@home.example',
            otherEmail: 'ada@home.example',
          },
        ],
        commitCount: 3,
        files: ['src/coupons.ts'],
        fileCount: 1,
        largest: [{ path: 'src/coupons.ts', size: 2048 }],
        callouts: ["Commits carry an email other than Git's user.email (ada@work.example): ada@home.example."],
      }),
    )
    vi.mocked(RemoteService.Push).mockResolvedValue(new PushResult({}))
    const onSynced = vi.fn()
    const { result } = renderHook(() => useRemoteSync(REPO, onSynced), { wrapper })

    act(() => void result.current.push())
    let dialog = await screen.findByRole('dialog', { name: 'Push' })
    expect(dialog).toHaveTextContent('main to origin/main')
    expect(dialog).toHaveTextContent('git@example.com:acme/app.git')
    expect(within(dialog).getByRole('list', { name: 'Worth a second look' })).toHaveTextContent('ada@home.example')
    const commits = within(dialog).getByRole('region', { name: 'Commits' })
    expect(commits).toHaveTextContent(/Commits · 3.*a1b2c3d.*Add coupons.*ada@home\.example.*2 more/)
    expect(within(dialog).getByRole('region', { name: 'Files' })).toHaveTextContent('src/coupons.ts2.0 KB')
    expect(within(dialog).queryByRole('region', { name: 'Largest files' })).not.toBeInTheDocument()
    expect(within(dialog).queryByRole('region', { name: 'Runs first' })).not.toBeInTheDocument()
    expect(RemoteService.PreviewPush).toHaveBeenCalledWith(REPO, 'push', '', '')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(RemoteService.Push).not.toHaveBeenCalled()

    act(() => void result.current.push())
    dialog = await screen.findByRole('dialog', { name: 'Push' })
    await userEvent.click(within(dialog).getByRole('button', { name: /^Push/ }))
    await vi.waitFor(() => expect(onSynced).toHaveBeenCalled())
  })

  it('pushes every tag to the primary remote', async () => {
    vi.mocked(RemoteService.List).mockResolvedValue([{ name: 'origin' }] as never)
    vi.mocked(RemoteService.PushTags).mockResolvedValue()
    const onSynced = vi.fn()
    const { result } = renderHook(() => useRemoteSync(REPO, onSynced), { wrapper })

    vi.mocked(RemoteService.PreviewPush).mockResolvedValue(
      preview(true, { branch: '', remoteBranch: '', tags: ['v1.0', 'v1.1'] }),
    )
    act(() => void result.current.pushTags())
    const dialog = await screen.findByRole('dialog', { name: 'Push tags' })
    expect(within(dialog).getByRole('region', { name: 'Tags' })).toHaveTextContent('Tags · 2v1.0 v1.1')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Push tags' }))

    await vi.waitFor(() => expect(onSynced).toHaveBeenCalled())
    expect(RemoteService.PreviewPush).toHaveBeenCalledWith(REPO, 'tags', 'origin', '')
    expect(RemoteService.PushTags).toHaveBeenCalledWith(REPO, 'origin', null)
  })

  it('names the pre-push hooks that run first, and opens Hooks in place of pushing', async () => {
    vi.mocked(RemoteService.PreviewPush).mockResolvedValue(
      preview(true, {
        prePush: [
          { name: 'pre-push', path: '/repos/app/.husky/pre-push', command: '', manager: 'Husky' },
          { name: 'lint', path: '', command: 'npm run lint', manager: '' },
        ],
      }),
    )
    const onOpenHooks = vi.fn()
    const { result } = renderHook(
      () => useRemoteSync(REPO, vi.fn(), undefined, undefined, undefined, { onOpenHooks }),
      {
        wrapper,
      },
    )

    act(() => void result.current.push())
    const dialog = await screen.findByRole('dialog', { name: 'Push' })
    expect(within(dialog).getByRole('region', { name: 'Runs first' })).toHaveTextContent(
      'Runs first · 2pre-push/repos/app/.husky/pre-pushHuskylintnpm run lint',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Open Hooks' }))

    expect(onOpenHooks).toHaveBeenCalled()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(RemoteService.Push).not.toHaveBeenCalled()
  })

  it('lists secrets in what goes, opens their commit or Tidy up, and says to rotate published ones', async () => {
    const message = 'Looks like github pat: ghp_…'
    vi.mocked(RemoteService.PreviewPush).mockResolvedValue(
      preview(
        true,
        {},
        {
          secrets: {
            found: [{ commit: 'c0ffee1234', path: 'b.env', line: 2, message }],
            count: 1,
            commitsNotRead: false,
          },
          pushedSecrets: {
            found: [{ commit: 'deadbeef99', path: 'old.env', line: 1, message }],
            count: 1,
            commitsNotRead: false,
          },
        },
      ),
    )
    const onOpenCommit = vi.fn()
    const onTidyUp = vi.fn()
    const { result } = renderHook(
      () => useRemoteSync(REPO, vi.fn(), undefined, undefined, undefined, { onOpenCommit, onTidyUp }),
      { wrapper },
    )

    act(() => void result.current.push())
    let dialog = await screen.findByRole('dialog', { name: 'Push' })
    expect(within(dialog).getByRole('region', { name: 'Secrets' })).toHaveTextContent(/c0ffee1.*b\.env:2.*github pat/)
    expect(within(dialog).getByRole('region', { name: 'Secrets already pushed' })).toHaveTextContent(
      /deadbee.*old\.env:1.*rotate each one/,
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'c0ffee1' }))
    expect(onOpenCommit).toHaveBeenCalledWith('c0ffee1234')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

    act(() => void result.current.push())
    dialog = await screen.findByRole('dialog', { name: 'Push' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Tidy up history' }))
    expect(onTidyUp).toHaveBeenCalled()
    expect(RemoteService.Push).not.toHaveBeenCalled()
  })

  it('pushes and reports the sync', async () => {
    vi.mocked(RemoteService.Push).mockResolvedValue(new PushResult({}))
    const onSynced = vi.fn()
    const { result } = renderHook(() => useRemoteSync(REPO, onSynced), { wrapper })

    await act(async () => result.current.push())

    expect(RemoteService.Push).toHaveBeenCalledWith(REPO, null)
    expect(onSynced).toHaveBeenCalled()
    expect(result.current.pushOp.error).toBeNull()
  })

  it('asks before pushing to a branch the host protects, and leaves the push unrun on cancel', async () => {
    vi.mocked(RemoteService.PushWarning).mockResolvedValue(
      new PushWarning({
        host: 'gitlab.com',
        branch: 'main',
        pattern: 'main',
        noPush: true,
        noForcePush: true,
        noDelete: true,
      }),
    )
    vi.mocked(RemoteService.Push).mockResolvedValue(new PushResult({}))
    const onSynced = vi.fn()
    const { result } = renderHook(() => useRemoteSync(REPO, onSynced), { wrapper })

    act(() => {
      void result.current.push()
    })
    let dialog = await screen.findByRole('dialog', { name: 'Push to a protected branch' })
    expect(dialog).toHaveTextContent('gitlab.com protects main and forbids direct pushes. The push may be rejected.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(RemoteService.Push).not.toHaveBeenCalled()

    act(() => {
      void result.current.push()
    })
    dialog = await screen.findByRole('dialog', { name: 'Push to a protected branch' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Push anyway' }))

    await vi.waitFor(() => expect(onSynced).toHaveBeenCalled())
    expect(RemoteService.PushWarning).toHaveBeenCalledWith(REPO, '')
  })

  it('names what the host forbids in the force-push confirmation', async () => {
    vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({
      current: 'release/1.0',
      upstream: 'origin/release/1.0',
    } as BranchStatusInfo)
    vi.mocked(RemoteService.PushWarning).mockResolvedValue(
      new PushWarning({
        host: 'gitlab.com',
        branch: 'release/1.0',
        pattern: 'release/*',
        restrictedPush: true,
        noForcePush: true,
        noDelete: true,
      }),
    )
    const { result } = renderHook(() => useRemoteSync(REPO, vi.fn()), { wrapper })

    act(() => void result.current.forcePush())
    const dialog = await screen.findByRole('dialog', { name: 'Force-push' })

    expect(dialog).toHaveTextContent(
      'gitlab.com protects release/1.0 (rule release/*) and forbids pushes except by some roles and force-pushes.',
    )
    expect(RemoteService.PushWarning).toHaveBeenCalledWith(REPO, 'origin/release/1.0')
  })

  it('force-pushes to the upstream it names, after confirming', async () => {
    vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({
      current: 'feature',
      upstream: 'team/origin/feat-x',
    } as BranchStatusInfo)
    vi.mocked(RemoteService.ForcePush).mockResolvedValue()
    vi.mocked(RemoteService.PreviewPush).mockResolvedValue(
      preview(true, {
        remote: 'team/origin',
        branch: 'feature',
        remoteBranch: 'feat-x',
        force: true,
        dropped: [
          {
            commit: {
              sha: 'aaaaaaa1',
              parents: ['bbbbbbb2'],
              subject: 'Old fix',
              authorName: 'Ada',
              authorEmail: 'ada@example.com',
            },
            replaced: true,
            others: false,
          },
          {
            commit: {
              sha: 'bbbbbbb2',
              parents: ['c0ffee3'],
              subject: 'Their fix',
              authorName: 'Bo',
              authorEmail: 'bo@example.com',
            },
            replaced: false,
            others: true,
          },
        ],
        droppedCount: 2,
        remoteTip: 'f00dfeed',
        trackedAt: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
      }),
    )
    const onSynced = vi.fn()
    const { result } = renderHook(() => useRemoteSync(REPO, onSynced), { wrapper })

    act(() => void result.current.forcePush())
    const dialog = await screen.findByRole('dialog', { name: 'Force-push' })
    expect(dialog).toHaveTextContent('feature to team/origin/feat-xForce')
    expect(dialog).toHaveTextContent('This rewrites remote history')
    expect(within(dialog).getByRole('region', { name: 'Commits' })).toHaveTextContent(
      /Commits · 0 · Leaves team\/origin\/feat-x · 2.*Old fix.*Replaced.*Their fix.*No match.*Other author/,
    )
    expect(dialog).toHaveTextContent(
      'As of the last fetch; team/origin/feat-x last changed here 2h ago. The force-push is refused if the remote branch is no longer where this shows it.',
    )
    expect(RemoteService.PreviewPush).toHaveBeenCalledWith(REPO, 'force', '', '')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Force-push' }))

    await vi.waitFor(() => expect(onSynced).toHaveBeenCalled())
    // The backend resolves the remote and branch from the upstream itself.
    expect(RemoteService.ForcePush).toHaveBeenCalledWith(REPO, 'f00dfeed', null)
  })

  it('pulls with rebase and reports the sync', async () => {
    vi.mocked(RemoteService.PullRebase).mockResolvedValue()
    const onSynced = vi.fn()
    const { result } = renderHook(() => useRemoteSync(REPO, onSynced), { wrapper })

    await act(async () => result.current.pullRebase())

    await vi.waitFor(() => expect(onSynced).toHaveBeenCalled())
    expect(RemoteService.PullRebase).toHaveBeenCalledWith(REPO, null)
    expect(RemoteService.Pull).not.toHaveBeenCalled()
  })

  it('pulls with a merge and reports the sync', async () => {
    vi.mocked(RemoteService.PullMerge).mockResolvedValue()
    const onSynced = vi.fn()
    const { result } = renderHook(() => useRemoteSync(REPO, onSynced), { wrapper })

    await act(async () => result.current.pullMerge())

    await vi.waitFor(() => expect(onSynced).toHaveBeenCalled())
    expect(RemoteService.PullMerge).toHaveBeenCalledWith(REPO, null)
    expect(RemoteService.Pull).not.toHaveBeenCalled()
  })

  it('pushes with an upstream on request and hands the result on instead of reporting it', async () => {
    vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({ current: 'topic' } as never)
    vi.mocked(RemoteService.List).mockResolvedValue([{ name: 'origin' }] as never)
    vi.mocked(RemoteService.PushSetUpstream).mockResolvedValue(new PushResult({ branch: 'topic' }))
    const onSynced = vi.fn()
    const onPushed = vi.fn()
    const then = vi.fn()
    const { result } = renderHook(() => useRemoteSync(REPO, onSynced, onPushed), { wrapper })

    vi.mocked(RemoteService.PreviewPush).mockResolvedValue(
      preview(true, { branch: 'topic', remoteBranch: 'topic', newBranch: true }),
    )
    act(() => void result.current.pushSetUpstream(then))
    const dialog = await screen.findByRole('dialog', { name: 'Push and set upstream' })
    expect(dialog).toHaveTextContent('topic to origin/topicNew branch')
    expect(RemoteService.PreviewPush).toHaveBeenCalledWith(REPO, 'set-upstream', 'origin', 'topic')
    await userEvent.click(within(dialog).getByRole('button', { name: /^Push/ }))

    await vi.waitFor(() => expect(then).toHaveBeenCalledWith(expect.objectContaining({ branch: 'topic' })))
    expect(RemoteService.PushSetUpstream).toHaveBeenCalledWith(REPO, 'origin', 'topic', null)
    expect(onSynced).toHaveBeenCalled()
    expect(onPushed).not.toHaveBeenCalled()
  })

  it('sets the upstream after confirming when the branch has none', async () => {
    vi.mocked(RemoteService.PreviewPush).mockImplementation(((_repo: string, kind: string) =>
      kind === 'push'
        ? Promise.reject(new Error('This branch has no upstream configured.'))
        : Promise.resolve(preview(true, { newBranch: true }))) as never)
    vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({ current: 'feature' } as BranchStatusInfo)
    vi.mocked(RemoteService.List).mockResolvedValue([{ name: 'origin', fetchUrl: '', pushUrl: '' }])
    vi.mocked(RemoteService.PushSetUpstream).mockResolvedValue(new PushResult({}))
    const onSynced = vi.fn()
    const { result } = renderHook(() => useRemoteSync(REPO, onSynced), { wrapper })

    act(() => {
      void result.current.push()
    })
    const dialog = await screen.findByRole('dialog', { name: 'Push and set upstream' })
    await userEvent.click(within(dialog).getByRole('button', { name: /^Push/ }))

    await vi.waitFor(() => expect(onSynced).toHaveBeenCalled())
    expect(RemoteService.PushSetUpstream).toHaveBeenCalledWith(REPO, 'origin', 'feature', null)
    expect(result.current.pushOp.error).toBeNull()
  })

  it('asks the user to sign in when the remote needs credentials, then retries with them', async () => {
    vi.mocked(RemoteService.Push)
      .mockRejectedValueOnce(new Error(NEEDS_CREDENTIALS))
      .mockRejectedValueOnce(new Error(AUTH_FAILED))
      .mockResolvedValueOnce(new PushResult({}))
    vi.mocked(RemoteService.CredentialHelper).mockResolvedValue('osxkeychain')
    const onSynced = vi.fn()
    const { result } = renderHook(() => useRemoteSync(REPO, onSynced), { wrapper })

    act(() => {
      void result.current.push()
    })
    let dialog = await screen.findByRole('dialog', { name: 'Sign in to remote' })
    expect(await within(dialog).findByText(/osxkeychain credential helper/)).toBeInTheDocument()
    await userEvent.type(within(dialog).getByLabelText('Username'), 'alice')
    await userEvent.type(within(dialog).getByLabelText('Password or token'), 'wrong{Enter}')

    dialog = await screen.findByRole('dialog', { name: 'Sign in to remote' })
    expect(within(dialog).getByRole('alert')).toHaveTextContent('didn’t accept')
    await userEvent.type(within(dialog).getByLabelText('Username'), 'alice')
    await userEvent.type(within(dialog).getByLabelText('Password or token'), 'ghp_token{Enter}')

    await vi.waitFor(() => expect(onSynced).toHaveBeenCalled())
    expect(vi.mocked(RemoteService.Push).mock.calls).toEqual([
      [REPO, null],
      [REPO, { username: 'alice', password: 'wrong' }],
      [REPO, { username: 'alice', password: 'ghp_token' }],
    ])
    expect(result.current.pushOp.error).toBeNull()
  })

  it('reports the original error when sign-in is cancelled', async () => {
    vi.mocked(RemoteService.Push).mockRejectedValue(new Error(NEEDS_CREDENTIALS))
    vi.mocked(RemoteService.CredentialHelper).mockResolvedValue('')
    const { result } = renderHook(() => useRemoteSync(REPO, vi.fn()), { wrapper })

    act(() => {
      void result.current.push()
    })
    const dialog = await screen.findByRole('dialog', { name: 'Sign in to remote' })
    expect(await within(dialog).findByText(/used once and not saved/)).toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await vi.waitFor(() => expect(result.current.pushOp.error).toBe(NEEDS_CREDENTIALS))
    expect(RemoteService.Push).toHaveBeenCalledTimes(1)
    expect(result.current.pushOp.running).toBe(false)
  })

  it('stops a push when cancelled, without reporting an error', async () => {
    const { promise, cancel } = pendingPush()
    vi.mocked(RemoteService.Push).mockReturnValue(promise as unknown as ReturnType<typeof RemoteService.Push>)
    const onSynced = vi.fn()
    const { result } = renderHook(() => useRemoteSync(REPO, onSynced), { wrapper })

    await act(async () => result.current.push())
    expect(result.current.pushOp.running).toBe(true)
    await act(async () => result.current.pushOp.cancel())

    expect(cancel).toHaveBeenCalled()
    expect(result.current.pushOp.running).toBe(false)
    expect(result.current.pushOp.error).toBeNull()
    expect(onSynced).not.toHaveBeenCalled()
  })

  it('reports why a push failed', async () => {
    vi.mocked(RemoteService.Push).mockRejectedValue(new Error('The remote stopped responding.'))
    const { result } = renderHook(() => useRemoteSync(REPO, vi.fn()), { wrapper })

    await act(async () => result.current.push())

    expect(result.current.pushOp.error).toBe('The remote stopped responding.')
  })

  it('keeps a failed pull with its repository, and offers the choice for that repository only', async () => {
    vi.mocked(RemoteService.Pull).mockRejectedValue(new Error(DIVERGED))
    vi.mocked(RemoteService.PullMerge).mockResolvedValue()
    const { result, rerender } = renderHook(({ repoPath }) => useRemoteSync(repoPath, vi.fn()), {
      wrapper,
      initialProps: { repoPath: REPO },
    })

    await act(async () => result.current.pull())
    expect(result.current.pullOp.error).toBe(DIVERGED)

    rerender({ repoPath: OTHER_REPO })
    expect(result.current.pullOp.error).toBeNull()

    rerender({ repoPath: REPO })
    expect(result.current.pullOp.error).toBe(DIVERGED)
    await act(async () => result.current.pullMerge())

    expect(RemoteService.PullMerge).toHaveBeenCalledWith(REPO, null)
    expect(result.current.pullOp.error).toBeNull()
  })

  it('keeps a push running in its repository while another is shown, and cancels it there', async () => {
    const { promise, cancel } = pendingPush()
    vi.mocked(RemoteService.Push).mockReturnValue(promise as unknown as ReturnType<typeof RemoteService.Push>)
    const { result, rerender } = renderHook(({ repoPath }) => useRemoteSync(repoPath, vi.fn()), {
      wrapper,
      initialProps: { repoPath: REPO },
    })

    await act(async () => result.current.push())
    rerender({ repoPath: OTHER_REPO })
    expect(result.current.pushOp.running).toBe(false)
    await act(async () => result.current.pushOp.cancel())
    expect(cancel).not.toHaveBeenCalled()

    rerender({ repoPath: REPO })
    expect(result.current.pushOp.running).toBe(true)
    await act(async () => result.current.pushOp.cancel())

    expect(cancel).toHaveBeenCalled()
    expect(result.current.pushOp.running).toBe(false)
  })
})
