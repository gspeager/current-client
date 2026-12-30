import clsx from 'clsx'
import { useLayoutEffect, useRef } from 'react'
import type { LucideIcon } from 'lucide-react'
import { useSlidingMarker } from './useSlidingMarker'
import './SegmentedControl.scss'

interface SegmentedControlOption<T extends string> {
  value: T
  label: string
  icon?: LucideIcon
}

interface SegmentedControlProps<T extends string> {
  // What the options choose, for a screen reader.
  label: string
  value: T
  onChange: (value: T) => void
  options: SegmentedControlOption<T>[]
  // As wide as its container, the options sharing the width.
  fill?: boolean
}

function SegmentedControl<T extends string>({
  label,
  value,
  onChange,
  options,
  fill = false,
}: SegmentedControlProps<T>) {
  const picked = useRef<T>()
  const container = useSlidingMarker<HTMLDivElement>(value, { picked: picked.current === value })
  // After the marker's own effect: a pick slides it once, not each time its value comes back.
  useLayoutEffect(() => {
    picked.current = undefined
  }, [value])
  return (
    <div
      ref={container}
      role="group"
      aria-label={label}
      className={clsx('segmented-control', fill && 'segmented-control-fill')}
    >
      {options.map((option) => {
        const Icon = option.icon
        return (
          <button
            key={option.value}
            type="button"
            className={
              value === option.value
                ? 'segmented-control-option segmented-control-option-active'
                : 'segmented-control-option'
            }
            aria-pressed={value === option.value}
            onClick={() => {
              picked.current = option.value
              onChange(option.value)
            }}
          >
            <span className={clsx('sliding-marker', value === option.value && 'sliding-marker-active')} />
            {Icon && <Icon size={14} strokeWidth={1.75} />}
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

export default SegmentedControl
