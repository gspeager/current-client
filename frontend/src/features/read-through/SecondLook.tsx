import type { RiskFindingInfo, RiskReportInfo } from '@current-client-bindings/app'
import PathText from '../../components/git/PathText'
import OverviewSection from './OverviewSection'
import { RISK_RULES } from '../../lib/riskRules'
import './SecondLook.scss'

interface SecondLookProps {
  report: RiskReportInfo | null
  error: string | null
  whole?: boolean
  listed: (path: string) => boolean
  onOpen: (finding: RiskFindingInfo) => void
}

// Facts about the change, a line each with its rule, in the rules' order. What it
// says and why the rule is there are in its tooltip, and opening it shows the line.
function SecondLook({ report, error, whole, listed, onOpen }: SecondLookProps) {
  const rules = RISK_RULES.map((rule) => ({
    ...rule,
    findings: report?.findings.filter((finding) => finding.rule === rule.id) ?? [],
    leftOut: report?.leftOut?.[rule.id] ?? 0,
  })).filter(({ findings, leftOut }) => findings.length + leftOut > 0)
  const total = rules.reduce((sum, { findings, leftOut }) => sum + findings.length + leftOut, 0)
  const leftOut = rules.reduce((sum, rule) => sum + rule.leftOut, 0)
  const summary = error
    ? 'Could not check'
    : !report
      ? 'Checking…'
      : total === 0
        ? 'Nothing flagged'
        : `${total} · ${rules.map(({ label, findings, leftOut }) => `${label.toLowerCase()} ${findings.length + leftOut}`).join(', ')}`
  return (
    <OverviewSection title="Worth a second look" summary={summary} whole={whole} open={total > 0 || !!error}>
      {error ? (
        <p className="changed-files-browser-error">{error}</p>
      ) : (
        total > 0 && (
          <>
            <ul className="read-through-note-list">
              {rules.flatMap(({ id, label, reason, findings }) =>
                findings.map((finding, i) => (
                  <li key={`${id}:${i}`}>
                    <button
                      type="button"
                      className="second-look-finding"
                      disabled={!listed(finding.path)}
                      title={`${finding.message}\n${reason}`}
                      onClick={() => onOpen(finding)}
                    >
                      <PathText path={where(finding)} className="second-look-where" />
                      <span className="second-look-rule">{label}</span>
                    </button>
                  </li>
                )),
              )}
              {leftOut > 0 && <li className="second-look-left-out">{leftOut} more not listed</li>}
            </ul>
            {report?.commitsNotRead && (
              <p className="changed-files-browser-hint">
                Only the total change was read for secrets. Commits are read one by one up to 500.
              </p>
            )}
          </>
        )
      )}
    </OverviewSection>
  )
}

function where({ path, line, oldLine }: RiskFindingInfo): string {
  return line ? `${path}:${line}` : oldLine ? `${path}:${oldLine} (old version)` : path
}

export default SecondLook
