interface OverviewHeadingProps {
  // Said while the file list holds only what changed since the last read, which
  // the section under this heading doesn't follow.
  whole?: boolean
  children: string
}

function OverviewHeading({ whole, children }: OverviewHeadingProps) {
  return (
    <h3 className="changed-files-browser-label read-through-heading">
      {children} {whole && <span className="read-through-scope">Whole change</span>}
    </h3>
  )
}

export default OverviewHeading
