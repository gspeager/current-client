import clsx from 'clsx'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import './TitleTooltips.scss'

const SHOW_DELAY_MS = 350
const GAP = 6

// Left and right are beside the owner, for a row whose neighbours a tooltip under it would cover.
type Place = 'below' | 'above' | 'left' | 'right'

interface Tip {
  text: string
  x: number
  y: number
  place: Place
  // The owner's other edge, where a tooltip beside it goes when it has no room.
  flipTo: number
  // The left edge of the owner's pane, which a tooltip beside it doesn't cross.
  least: number
}

// Draws every `title` as the app's own tooltip, on hover and on keyboard focus.
// `data-tooltip-place` on the owner, "left", "right" or "above", moves it from under the owner.
// The attribute comes off while the tooltip shows, so the OS doesn't draw its
// own as well, and goes back afterwards for React to keep managing.
function TitleTooltips({ root }: { root: HTMLElement }) {
  const [tip, setTip] = useState<Tip | null>(null)
  const tipRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let timer = 0
    let owner: HTMLElement | null = null
    let text = ''

    const hide = () => {
      window.clearTimeout(timer)
      if (owner && text && !owner.hasAttribute('title')) owner.setAttribute('title', text)
      owner = null
      text = ''
      setTip(null)
    }

    const show = (el: HTMLElement) => {
      if (el === owner) return
      hide()
      const value = el.getAttribute('title')
      if (!value) return
      // Text that is fully on screen doesn't need saying again.
      if (el.textContent?.trim() === value && el.scrollWidth <= el.clientWidth) return
      owner = el
      text = value
      el.removeAttribute('title')
      timer = window.setTimeout(() => {
        const box = el.getBoundingClientRect()
        const asked = el.dataset.tooltipPlace as Place | undefined
        const place = asked ?? (box.bottom + 48 > window.innerHeight ? 'above' : 'below')
        if (place === 'left' || place === 'right') {
          const [left, right] = [box.left - GAP, box.right + GAP]
          const y = box.top + box.height / 2
          const least = Math.max(8, el.closest('[data-pane]')?.getBoundingClientRect().left ?? 0)
          setTip({
            text: value,
            x: place === 'left' ? left : right,
            y,
            place,
            flipTo: place === 'left' ? right : left,
            least,
          })
          return
        }
        setTip({
          text: value,
          x: Math.min(Math.max(box.left + box.width / 2, 8), window.innerWidth - 8),
          y: place === 'above' ? box.top - GAP : box.bottom + GAP,
          place,
          flipTo: 0,
          least: 8,
        })
      }, SHOW_DELAY_MS)
    }

    const onOver = (e: MouseEvent) => {
      const el = (e.target as Element).closest<HTMLElement>('[title]')
      if (el) show(el)
      else if (owner && !owner.contains(e.target as Node)) hide()
    }
    // Only for focus the keyboard moved, not a dialog placing it on opening.
    let navigating = false
    const onFocus = (e: FocusEvent) => {
      const el = e.target as HTMLElement
      if (navigating && el.hasAttribute('title') && !el.classList.contains('modal-close')) show(el)
    }
    const onKey = (e: KeyboardEvent) => {
      navigating = e.key === 'Tab' || e.key.startsWith('Arrow') || e.key === 'F6'
      if (e.key === 'Escape' && owner) hide()
    }

    root.addEventListener('mouseover', onOver)
    root.addEventListener('focusin', onFocus)
    root.addEventListener('focusout', hide)
    root.addEventListener('mousedown', hide)
    root.addEventListener('keydown', onKey, true)
    root.addEventListener('wheel', hide, { passive: true })
    return () => {
      hide()
      root.removeEventListener('mouseover', onOver)
      root.removeEventListener('focusin', onFocus)
      root.removeEventListener('focusout', hide)
      root.removeEventListener('mousedown', hide)
      root.removeEventListener('keydown', onKey, true)
      root.removeEventListener('wheel', hide)
    }
  }, [root])

  // Pulled back inside the window once its width is known.
  useLayoutEffect(() => {
    const el = tipRef.current
    if (!el || !tip) return
    const width = el.offsetWidth
    const centered = Math.min(Math.max(tip.x, width / 2 + 8), window.innerWidth - width / 2 - 8)
    const leftward = (edge: number) => edge - width
    const fits = (left: number) => left >= tip.least && left + width + 8 <= window.innerWidth
    const beside = tip.place === 'left' ? [leftward(tip.x), tip.flipTo] : [tip.x, leftward(tip.flipTo)]
    const x = tip.place === 'left' || tip.place === 'right' ? (fits(beside[0]) ? beside[0] : beside[1]) : centered
    el.style.left = `${x}px`
  }, [tip])

  if (!tip) return null
  return createPortal(
    <div
      ref={tipRef}
      role="tooltip"
      className={clsx('title-tooltip', `title-tooltip-${tip.place}`)}
      style={{ left: tip.x, top: tip.y }}
    >
      {tip.text}
    </div>,
    root,
  )
}

export default TitleTooltips
