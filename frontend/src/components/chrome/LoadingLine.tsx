import type { ReactNode } from 'react'

// A line said while something is read, announced to a screen reader. Its container
// sets aria-busy.
function LoadingLine({ className, children }: { className: string; children: ReactNode }) {
  return (
    <p className={className} role="status">
      {children}
    </p>
  )
}

export default LoadingLine
