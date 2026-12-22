import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { useCurrentClientRoot } from './currentClientRoot'

export interface Size {
  width: number
  height: number
}

export function useElementSize(box: RefObject<HTMLElement>): Size {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = box.current!
    // A hidden view has no size, and keeps its picture.
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = el
      if (width > 0) setSize((was) => (was.width === width && was.height === height ? was : { width, height }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [box])
  return size
}

// Draws the layout on the canvas, and again when the theme changes.
export function useCanvas<T extends Size>(
  layout: T,
  draw: (context: CanvasRenderingContext2D, layout: T, element: Element) => void,
): RefObject<HTMLCanvasElement> {
  const canvas = useRef<HTMLCanvasElement>(null)
  const { element: themed } = useCurrentClientRoot()
  const drawing = useRef(draw)
  drawing.current = draw
  useLayoutEffect(() => {
    const redraw = () => {
      const el = canvas.current
      const context = el?.getContext('2d')
      if (!el || !context || layout.width === 0) return
      const ratio = window.devicePixelRatio || 1
      el.width = Math.round(layout.width * ratio)
      el.height = Math.round(layout.height * ratio)
      context.scale(ratio, ratio)
      drawing.current(context, layout, el)
    }
    redraw()
    const observer = new MutationObserver(redraw)
    if (themed) observer.observe(themed, { attributes: true, attributeFilter: ['data-theme'] })
    // Text drawn before its font has loaded is in a fallback, so it's drawn again.
    let current = true
    void document.fonts?.ready.then(() => current && redraw())
    return () => {
      current = false
      observer.disconnect()
    }
  }, [layout, themed])
  return canvas
}
