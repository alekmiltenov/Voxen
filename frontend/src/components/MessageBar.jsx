import { useLayoutEffect, useRef } from 'react'

const SIZES = [1, 0.85, 0.7, 0.6, 0.5, 0.4]

// Text as large as its box allows. If it is still too long, the end stays visible.
export function FitText({ children }) {
  const box = useRef(null)
  useLayoutEffect(() => {
    const element = box.current
    const fit = () => {
      for (const size of SIZES) {
        element.style.setProperty('--fit', size)
        if (element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth) break
      }
      element.scrollTop = element.scrollHeight
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(element)
    return () => observer.disconnect()
  }, [children])
  return <p className="fit-text" ref={box}>{children}</p>
}

// The sentence, large enough for people on the other side of the bed.
export function MessageBar({ text, placeholder }) {
  return (
    <div className="message" data-empty={!text || undefined} aria-live="polite">
      <FitText>{text || placeholder}</FitText>
    </div>
  )
}
