import { useEffect, useState } from 'react'
import { IconBox, IconX } from './Icons'

const DISMISS_KEY = 'pl-install-dismissed'

/** iOS Safari never fires `beforeinstallprompt`, so installing is a manual
 *  Share -> Add to Home Screen. We detect it and show the instruction instead
 *  of a button that could not work. This matters because on iOS push
 *  notifications only work once the app is installed to the home screen. */
const isIos = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent)

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as any).standalone === true

export default function InstallBanner() {
  const [prompt, setPrompt] = useState<any>(null)
  const [show, setShow] = useState(false)

  useEffect(() => {
    if (isStandalone() || localStorage.getItem(DISMISS_KEY)) return

    const onPrompt = (e: Event) => {
      e.preventDefault()
      setPrompt(e)
      setShow(true)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)

    // iOS gets the manual instruction after a short delay (no event to wait for)
    let t: number | undefined
    if (isIos()) t = window.setTimeout(() => setShow(true), 2500)

    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt)
      if (t) window.clearTimeout(t)
    }
  }, [])

  if (!show) return null

  const install = async () => {
    if (!prompt) return
    prompt.prompt()
    const { outcome } = await prompt.userChoice
    if (outcome === 'accepted') setShow(false)
    setPrompt(null)
  }

  const never = () => {
    localStorage.setItem(DISMISS_KEY, '1')
    setShow(false)
  }

  return (
    <div className="install-banner" style={{ paddingBottom: 24 }}>
      <span className="ib-icon"><IconBox s={21} /></span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="ib-title">Install Parcel Locker</div>
        <div className="ib-sub">
          {prompt
            ? 'Get the app — faster, with alarm alerts'
            : 'Tap Share, then “Add to Home Screen” for alarm alerts'}
        </div>
      </div>
      {prompt && (
        <button className="btn" onClick={install}>
          Install
        </button>
      )}
      <button className="ib-x" onClick={() => setShow(false)} aria-label="Close">
        <IconX s={17} />
      </button>
      <button className="ib-dismiss" onClick={never}>
        Don’t show again
      </button>
    </div>
  )
}
