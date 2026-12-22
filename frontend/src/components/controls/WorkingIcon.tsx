import { useState } from 'react'
import clsx from 'clsx'
import { LoaderCircle, type LucideIcon } from 'lucide-react'
import './WorkingIcon.scss'

interface WorkingIconProps {
  icon?: LucideIcon
  working?: boolean
  size?: number
  strokeWidth?: number
}

// Turns while working, then finishes the turn it's on, so a quick action doesn't
// twitch. The words beside it say what is running.
function WorkingIcon({ icon: Icon = LoaderCircle, working = true, size = 14, strokeWidth = 1.75 }: WorkingIconProps) {
  const [turning, setTurning] = useState(working)
  if (working && !turning) setTurning(true)
  return (
    <Icon
      size={size}
      strokeWidth={strokeWidth}
      className={clsx(turning && 'working-icon')}
      onAnimationIteration={() => {
        if (!working) setTurning(false)
      }}
    />
  )
}

export default WorkingIcon
