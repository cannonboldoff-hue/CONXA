"use client"
// Step-by-step guide for the Build Studio practice tour. It points at the one control to use next and
// ignores every other click, so every person records the same steps (the same recording means Conxa can
// reuse stored answers instead of asking the model). Studio switches it on ONLY for a practice recording
// (a short-lived cookie); a test run, a signed-in browser or a normal visit sees nothing.
// It lives in a shadow root and takes no clicks itself, so the recorder never sees it.
import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"

type Step = {
  text: () => string
  /** The control(s) the person may use right now. */
  els: () => HTMLElement[]
  /** "click": move on when one is clicked. "state": move on when `done()` says the page changed. */
  kind: "click" | "state"
  done?: () => boolean
}
type Rect = { x: number; y: number; w: number; h: number }

const $ = (id: string) => document.querySelector<HTMLElement>(`[data-practice="${id}"]`)
const one = (id: string) => { const e = $(id); return e ? [e] : [] }
const starting = (prefix: string) => [...document.querySelectorAll<HTMLElement>(`[data-practice^="${prefix}"]`)]
const val = (id: string) => ($(id) as HTMLInputElement | HTMLSelectElement | null)?.value ?? ""
const isChecked = (e: HTMLElement) => (e as HTMLInputElement).checked

const click = (id: string, text: string): Step => ({ text: () => text, els: () => one(id), kind: "click" })
const pick = (id: string, value: string, label = value): Step => ({
  text: () => `Choose “${label}”`, els: () => one(id), kind: "state", done: () => val(id) === value,
})
const type = (id: string, value: string, text = `Type: ${value}`): Step => ({
  text: () => text, els: () => one(id), kind: "state", done: () => val(id) === value,
})

const TICK_UNPAID: Step = {
  text: () => "Tick the unpaid orders, one by one",
  els: () => starting("pick-").filter((c) => !isChecked(c)).slice(0, 1),
  kind: "state",
  done: () => { const b = starting("pick-"); return b.length > 0 && b.every(isChecked) },
}

// Mirrors the four demos in Build Studio's tour script. The values are fixed on purpose.
const SCRIPTS: Record<string, Step[]> = {
  onboarding: [
    type("contact-name", "Maria Lopez"),
    type("contact-email", "maria@example.com"),
    type("contact-company", "Acme Ltd"),
    click("contact-save", "Click Save customer"),
    { text: () => "Click Open a deal next to Maria Lopez", els: () => starting("open-deal-").slice(-1), kind: "click" },
    click("deal-add", "Click Add to quote"),
    pick("deal-product", "Team plan"),
    click("deal-add", "Click Add to quote again"),
    click("send-quote", "Click Send quote"),
    click("send-quote-yes", "Click Yes, send it"),
    pick("deal-stage", "Won"),
  ],
  support: [
    pick("inbox-sort", "oldest", "Oldest first"),
    click("open-ticket-0", "Click Open on the first request"),
    click("lookup-customer", "Click Look up customer"),
    pick("ticket-priority", "Urgent"),
    pick("ticket-category", "Billing"),
    pick("ticket-agent", "Maya Chen"),
    pick("reply-template", "Thanks, we're on it"),
    click("reply-send", "Click Send reply"),
    click("ticket-close", "Click Close request"),
  ],
  billing: [
    pick("orders-month", "2026-09", "September 2026"),
    click("orders-export", "Click Download report"),
    TICK_UNPAID,
    click("orders-invoice", "Click Create invoice"),
    type("discount-code", "SAVE10"),
    click("discount-apply", "Click Apply"),
    click("invoice-submit", "Click Send for approval"),
  ],
  leave: [
    click("leave-balance", "Click Check my balance"),
    click("nav-people", "Now click People at the top to go back"),
    pick("leave-type", "Sick"),
    type("leave-from", "2026-12-07", "Set the first day to 7 December 2026 (type it or use the calendar)"),
    type("leave-to", "2026-12-08", "Set the last day to 8 December 2026"),
    click("leave-submit", "Click Send request"),
    pick("view-as", "Manager"),
    { text: () => "Click Approve", els: () => starting("approve-").slice(0, 1), kind: "click" },
  ],
}

const COOKIE = /(?:^|;\s*)practice_guide=([a-z]+)/
const DEMO_KEY = "practice_guide_demo"
const STEP_KEY = "practice_guide_step"
/** If the control never shows up, say so. The page stays locked: nothing else may be touched. */
const GIVE_UP_MS = 15000
const PAD = 5

export function PracticeGuide() {
  const [demo, setDemo] = useState<string | null>(null)
  const [idx, setIdx] = useState(0)
  const [rects, setRects] = useState<Rect[]>([])
  const [text, setText] = useState("")
  const [stuck, setStuck] = useState(false)
  const [nudged, setNudged] = useState(false)
  const [root, setRoot] = useState<ShadowRoot | null>(null)
  const elsRef = useRef<HTMLElement[]>([])

  const steps = demo ? SCRIPTS[demo] ?? [] : []
  const step = steps[idx]

  // Start only from the cookie Studio set for a practice recording; remember it for this tab, then drop it.
  useEffect(() => {
    const m = COOKIE.exec(document.cookie)
    if (m && SCRIPTS[m[1]]) {
      window.sessionStorage.setItem(DEMO_KEY, m[1])
      window.sessionStorage.setItem(STEP_KEY, "0")
      document.cookie = "practice_guide=; Max-Age=0; path=/"
    }
    const d = window.sessionStorage.getItem(DEMO_KEY)
    if (!d || !SCRIPTS[d]) return
    const host = document.createElement("div")
    host.setAttribute("aria-hidden", "true")
    document.body.appendChild(host)
    setRoot(host.attachShadow({ mode: "open" }))
    setIdx(Number(window.sessionStorage.getItem(STEP_KEY)) || 0)
    setDemo(d)
    return () => host.remove()
  }, [])

  useEffect(() => { if (demo) window.sessionStorage.setItem(STEP_KEY, String(idx)) }, [demo, idx])

  // Find the control, move on when the page shows the step is done, and give up on a missing control.
  useEffect(() => {
    if (!step) { setRects([]); elsRef.current = []; return }
    const at = idx
    const started = Date.now()
    setStuck(false)
    const tick = () => {
      if (step.kind === "state" && step.done?.()) { setIdx((i) => (i === at ? i + 1 : i)); return }
      const els = step.els().filter((e) => e.isConnected)
      elsRef.current = els
      setText(step.text())
      const next = els.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0)
        .map((r) => ({ x: r.left - PAD, y: r.top - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2 }))
      setRects((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
      setStuck(next.length === 0 && Date.now() - started > GIVE_UP_MS)
    }
    tick()
    const t = window.setInterval(tick, 150)
    return () => window.clearInterval(t)
  }, [step, idx])

  // Block everything the person's hand does outside the highlighted control, for as long as the guide is on (also
  // when the control is missing, and after the last step). Window capture runs before the recorder's own listeners,
  // so a blocked event is never recorded. Page-made (untrusted) events are left alone.
  useEffect(() => {
    if (!demo) return
    const guard = (e: Event) => {
      if (!e.isTrusted) return
      const t = e.target as Node | null
      const ok = !!step && !!t && elsRef.current.some((el) => el.contains(t))
      if (ok) {
        if (e.type === "click" && step?.kind === "click") { const at = idx; window.setTimeout(() => setIdx((i) => (i === at ? i + 1 : i)), 0) }
        return
      }
      e.stopImmediatePropagation()
      e.preventDefault()
      if (e.type === "pointerdown") { setNudged(true); window.setTimeout(() => setNudged(false), 350) }
    }
    const types = ["pointerdown", "mousedown", "mouseup", "pointerup", "click", "dblclick", "auxclick", "contextmenu",
      "keydown", "keyup", "keypress", "beforeinput", "dragstart", "drop", "selectstart", "submit"]
    for (const n of types) window.addEventListener(n, guard, true)
    return () => { for (const n of types) window.removeEventListener(n, guard, true) }
  }, [demo, step, idx])

  if (!demo || !root) return null

  const W = window.innerWidth
  const H = window.innerHeight
  const first = rects[0]
  const noteStyle: React.CSSProperties = first
    ? { left: Math.max(10, Math.min(first.x, W - 330)), top: first.y + first.h + 100 > H ? Math.max(10, first.y - 80) : first.y + first.h + 10 }
    : { right: 16, bottom: 16 }
  const msg = !step ? "All done! Now click Finish and save in Conxa, on the left."
    : stuck ? "This step can’t load right now. Wait a moment, or start the demo again from Conxa."
    : first ? text : "One moment…"

  return createPortal(
    <div style={{ all: "initial" }}>
      {!stuck && rects.map((r, i) => (
        <div key={i} style={{ position: "fixed", left: r.x, top: r.y, width: r.w, height: r.h, border: "2px solid #22d3ee", borderRadius: 10, boxShadow: "0 0 0 4px rgba(34,211,238,.25)", pointerEvents: "none", zIndex: 2147483646 }} />
      ))}
      <div style={{
        position: "fixed", width: 300, boxSizing: "border-box", padding: "10px 14px", borderRadius: 12, background: nudged ? "#67e8f9" : "#22d3ee",
        color: "#06080b", font: "500 14px/1.35 system-ui, sans-serif", boxShadow: "0 8px 24px rgba(0,0,0,.25)", pointerEvents: "none", zIndex: 2147483647,
        transform: nudged ? "scale(1.04)" : "none", transition: "transform .15s, background .15s", ...noteStyle,
      }}>
        <div>{msg}</div>
        {step && <div style={{ marginTop: 4, fontSize: 12, fontWeight: 400, opacity: 0.7 }}>Step {idx + 1} of {steps.length}</div>}
      </div>
    </div>,
    root as unknown as Element,
  )
}
