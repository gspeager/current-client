import { useState } from 'react'
import { IdentityService } from '@current-client-bindings/app'
import { errorMessage } from '../../lib/errors'
import { identityChanged } from '../../lib/identities'
import { useAsyncData } from '../../lib/useAsyncData'
import './IdentityPrompt.scss'

interface IdentityRuleWarningProps {
  repoPath: string
  // Changes when the repository's identity may have.
  refreshKey?: unknown
  onUsed: () => void
}

// An identity rule this repository's remotes match, while a commit would
// carry another email.
function IdentityRuleWarning({ repoPath, refreshKey, onUsed }: IdentityRuleWarningProps) {
  const [error, setError] = useState<string | null>(null)
  const { data: mismatch } = useAsyncData(() => IdentityService.CommitIdentity(repoPath), [repoPath], {
    refreshKey,
  })
  if (!mismatch) return null

  const use = () =>
    IdentityService.UseIdentityRule(repoPath, mismatch.pattern)
      .then(() => {
        setError(null)
        identityChanged()
        onUsed()
      })
      .catch((err: unknown) => setError(errorMessage(err)))

  return (
    <div className="identity-prompt" role="status">
      <p className="identity-prompt-title">
        A remote matches {mismatch.pattern}, which commits as {mismatch.email}.{' '}
        {mismatch.current ? `This commit would carry ${mismatch.current}.` : 'Git has no identity to commit with.'}
      </p>
      <button type="button" onClick={() => void use()}>
        Use {mismatch.email}
      </button>
      {error && <p className="identity-prompt-error">Could not save: {error}</p>}
    </div>
  )
}

export default IdentityRuleWarning
