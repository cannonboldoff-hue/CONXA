import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { accessMe } from '@/api/accessApi'
import { allowedModes } from '@/lib/shellMode'
import { addGroupApp, createGroup, fetchGroups } from '@/api/groupsApi'
import { useShellStore } from '@/store/shellStore'
import { cmd } from '@/lib/ipc'
import { DEMOS, getDemo, guideSteps, type DemoId } from '@/lib/tourScripts'
import { tourActive, useTourStore } from '@/store/tourStore'

type Rect = { x: number; y: number; w: number; h: number }
const PAD = 6
/** If a locked step's control never shows up (practice site or network down) the note says so and offers a way out.
 * The lock itself never lifts on its own. */
const GIVE_UP_MS = 15000
/** A step that waits for a card that can be minutes away (a recording being understood, a test running). */
const PATIENT_GIVE_UP_MS = 300000

const sel = (id: string) => `[data-tour~="${id}"]`
const find = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(sel(id))
/** The part of ``el`` a person can see: its box cut to every scrolling box around it. */
const visibleRect = (el: HTMLElement) => {
  let { top, bottom, left, right } = el.getBoundingClientRect()
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (!/(auto|scroll|hidden)/.test(getComputedStyle(p).overflowY)) continue
    const c = p.getBoundingClientRect()
    top = Math.max(top, c.top); bottom = Math.min(bottom, c.bottom); left = Math.max(left, c.left); right = Math.min(right, c.right)
  }
  top = Math.max(top, 0); bottom = Math.min(bottom, window.innerHeight)
  return { left, top, width: right - left, height: bottom - top }
}
const inside = (node: EventTarget | null, ids: string[]) =>
  node instanceof Element && ids.some((id) => node.closest(sel(id)))

/** Chooses which practice demo to run. Shown to a new Beginner and from Settings → About → Replay. */
export function DemoPicker() {
  const picking = useTourStore((s) => s.picking)
  const canCancel = useTourStore((s) => s.done.length > 0 || s.mode === 'experienced')
  const start = useTourStore((s) => s.start)
  const setPicking = useTourStore((s) => s.setPicking)
  const [problem, setProblem] = useState('')
  // Setting a demo up takes a few seconds; a second press would reset the practice halfway through.
  const starting = useRef(false)
  const [waiting, setWaiting] = useState(false)
  const navigate = useNavigate()
  const qc = useQueryClient()
  const me = useQuery({ queryKey: ['access-me'], queryFn: accessMe, retry: false, staleTime: 60_000 })
  const canBuild = allowedModes(me.data).includes('builder')
  const setDraft = useShellStore((s) => s.setNewWorkflowDraft)
  // The practice runs in its own group, which Conxa makes here so the person never has to.
  const begin = async (id: DemoId) => {
    const demo = getDemo(id)
    if (!demo || starting.current) return
    starting.current = true
    setWaiting(true)
    setProblem('')
    try {
      if (!canBuild) {   // people who only run get the four ready-made practice workflows
        await cmd('practice_install', { web_origin: window.conxa.webOrigin })
        await qc.invalidateQueries({ queryKey: ['my-workflows'] })
        start(`run-${id}`)
        navigate('/chat')
        return
      }
      const found = (await fetchGroups()).groups.find((g) => g.name === 'Practice')
      const groupId = found?.id ?? (await createGroup('Practice', { practice: true })).group.id
      if (!found) {
        await addGroupApp(groupId, 'Conxa practice', `${window.conxa.webOrigin}/sign-in?redirect_url=%2Fpractice`, `${window.conxa.webOrigin}/practice`)
      }
      // A replay needs a name that is not taken, or Send would be refused behind the lock.
      let name = demo.workflowName
      for (let n = 2; n < 20; n++) {
        const free = await cmd<{ available: boolean | null }>('workflow_name_check', { name }).catch(() => null)
        if (free?.available !== false) break
        name = `${demo.workflowName} ${n}`
      }
      await Promise.all([qc.invalidateQueries({ queryKey: ['groups'] }), qc.invalidateQueries({ queryKey: ['workflows'] })])
      setDraft({ group_id: groupId, name, starting_page: `${window.conxa.webOrigin}${demo.startPath}` })
    } catch {
      setProblem('The practice could not be set up. Check your connection and try again.')
      return
    } finally {
      starting.current = false
      setWaiting(false)
    }
    start(id)
    navigate('/new')
  }
  return (
    <Dialog open={picking} onOpenChange={(o) => { if (!o && (canCancel || problem || !canBuild)) setPicking(false) }}>
      <DialogContent showCloseButton={false} className="gap-4 sm:max-w-[560px]">
        <DialogTitle className="text-lg font-semibold">Pick the one closest to your job</DialogTitle>
        <DialogDescription className="text-sm text-[var(--text-secondary)]">
          {canBuild ? 'You will teach Conxa a real job' : 'You will run a real job'} on a practice company. Nothing here is real, so you cannot break anything.
        </DialogDescription>
        <div className="grid gap-2.5">
          {DEMOS.map((d) => (
            <button
              key={d.id}
              type="button"
              disabled={waiting}
              onClick={() => void begin(d.id)}
              className="disabled:opacity-50 rounded-[10px] border border-[var(--border-default)] px-4 py-3 text-left outline-none hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-brand/55"
            >
              <span className="block text-sm font-medium text-[var(--text-primary)]">{d.title}</span>
              <span className="block text-xs text-[var(--text-secondary)]">{d.blurb}</span>
            </button>
          ))}
        </div>
        {waiting && <p role="status" className="text-sm text-[var(--text-secondary)]">Getting your practice ready…</p>}
        {problem && <p role="alert" className="text-sm text-status-error">✕ {problem}</p>}
        {(canCancel || problem || !canBuild) && <Button variant="ghost" className="justify-self-end" onClick={() => setPicking(false)}>Not now</Button>}
      </DialogContent>
    </Dialog>
  )
}

/**
 * The spotlight. Dims the whole window except the controls the current step names, blocks every other
 * click, and moves on when the person does the thing. Free-roam steps (recording, answering questions)
 * only show a note. Nothing here changes what the app does: it only points and waits.
 */
export function TourOverlay() {
  const demoId = useTourStore((s) => s.demo)
  const mode = useTourStore((s) => s.mode)
  const stepIdx = useTourStore((s) => s.step)
  const setStep = useTourStore((s) => s.setStep)
  const finish = useTourStore((s) => s.finish)
  const active = tourActive({ mode, demo: demoId })
  const steps = useMemo(() => guideSteps(demoId), [demoId])
  const navigate = useNavigate()
  const step = active ? steps[stepIdx] : undefined
  const [rects, setRects] = useState<Rect[]>([])
  const [gaveUp, setGaveUp] = useState(false)
  const [failed, setFailed] = useState(false)
  const blockerRef = useRef<HTMLDivElement>(null)

  const advance = () => {
    if (stepIdx + 1 < steps.length) setStep(stepIdx + 1)
    else finish()
  }
  const advanceRef = useRef(advance)
  advanceRef.current = advance

  useEffect(() => {
    if (step?.path) navigate(step.path)
  }, [step]) // eslint-disable-line react-hooks/exhaustive-deps

  // A note drawn inside the sign-in browser (main process allows it only on the practice website).
  useEffect(() => {
    void window.conxa?.tourHint?.(step?.browserHint ? { target: step.browserHint.target ?? '', text: step.browserHint.text } : null)
    return () => { void window.conxa?.tourHint?.(null) }
  }, [step])

  // While a guided demo runs, the browser panel gets no controls of its own (shortcuts, menu, tabs, address bar).
  // Not on the Chat run steps: the sign-in page opens in its own tab, which the person has to be able to pick.
  const browserLocked = active && !step?.id.startsWith('chat-')
  useEffect(() => {
    void window.conxa?.tourLock?.(browserLocked)
    return () => { void window.conxa?.tourLock?.(false) }
  }, [browserLocked])

  // Measure the highlighted controls, and give up on a lock whose control never appears.
  useEffect(() => {
    setGaveUp(false)
    setFailed(false)
    setRects([])
    if (!step?.target?.length) return
    const ids = step.target
    const started = Date.now()
    const measure = () => {
      const next: Rect[] = []
      for (const id of ids) {
        const el = find(id)
        if (!el) continue
        let r = visibleRect(el)
        // Only a control with nothing showing is scrolled to: scrolling a tall card that is already on screen would
        // drag its title out of sight every time, and undo the person's own scrolling.
        if (r.height <= 0 && el.getBoundingClientRect().height > 0) { el.scrollIntoView({ block: 'nearest' }); r = visibleRect(el) }
        if (r.width > 0 && r.height > 0) next.push({ x: r.left - PAD, y: r.top - PAD, w: r.width + PAD * 2, h: r.height + PAD * 2 })
      }
      setRects((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
      if (next.length === 0 && step.lock && Date.now() - started > (step.patient ? PATIENT_GIVE_UP_MS : GIVE_UP_MS)) setGaveUp(true)
      if (next.length > 0) setGaveUp(false)
      if (step.failed && find(step.failed)) { setFailed(true); setGaveUp(true) }
    }
    measure()
    const t = window.setInterval(measure, 200)
    // The hole follows its control at once when something scrolls, so no other control can sit under a stale hole.
    window.addEventListener('scroll', measure, true)
    return () => { window.clearInterval(t); window.removeEventListener('scroll', measure, true) }
  }, [step])

  // Finish the step when the person does what it asks.
  useEffect(() => {
    if (!step) return
    const adv = step.advance
    if ('click' in adv) {
      const onClick = (e: MouseEvent) => { if (inside(e.target, [adv.click])) window.setTimeout(() => advanceRef.current(), 0) }
      document.addEventListener('click', onClick, true)
      return () => document.removeEventListener('click', onClick, true)
    }
    if ('appear' in adv) {
      const t = window.setInterval(() => {
        const el = find(adv.appear)
        if (el && !(el as HTMLButtonElement).disabled) advanceRef.current()
      }, 300)
      return () => window.clearInterval(t)
    }
  }, [step])

  // A locked step stays locked whether or not its control is on screen yet: until it is measured the whole window is
  // blocked, so nothing but the pointed-at control ever takes a click or a key.
  const locked = !!step?.lock
  const targetIds = step?.target ?? []

  // While locked, only the highlighted controls take clicks or keys (Tab included). Escape cannot close the dialog
  // underneath.
  useEffect(() => {
    if (!locked) return
    const onKey = (e: KeyboardEvent) => {
      // The note's own button (Next) stays usable from the keyboard.
      if (e.key === 'Escape' || !inside(e.target, [...targetIds, 'tour-note'])) { e.stopPropagation(); e.preventDefault() }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [locked, targetIds.join('|')]) // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the dialog underneath from treating a click on the dimmed area as "click outside".
  useEffect(() => {
    const el = blockerRef.current
    if (!el) return
    const stop = (e: Event) => e.stopPropagation()
    for (const n of ['pointerdown', 'mousedown', 'click']) el.addEventListener(n, stop)
    return () => { for (const n of ['pointerdown', 'mousedown', 'click']) el.removeEventListener(n, stop) }
  }, [locked])

  if (!step) return null
  // The card this step points at is not on screen yet (saving, watching, compiling): say nothing rather than
  // park a note over the chat. The window stays blocked meanwhile.
  const quiet = !!step.patient && rects.length === 0 && !gaveUp
  // The closing step is a blue pop-up in the middle of the window, in the tour's own colour.
  if (step.id === 'done') {
    return createPortal(
      <div className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/50">
        <div role="status" className="w-[420px] rounded-[14px] bg-[#22d3ee] px-6 py-5 text-[#06080b] shadow-2xl">
          <p className="text-lg font-semibold">Practice finished</p>
          <p className="mt-2 text-sm leading-snug">{step.detail}</p>
          <p className="mt-2 text-sm font-semibold leading-snug">{step.text}</p>
          <div className="mt-4 flex items-center justify-between text-xs text-[#06080b]/70">
            <span>Step {stepIdx + 1} of {steps.length}</span>
            <Button size="sm" className="bg-[#06080b] text-white hover:bg-[#06080b]/85" onClick={advance}>Finish tour</Button>
          </div>
        </div>
      </div>,
      document.body,
    )
  }

  const W = window.innerWidth
  const H = window.innerHeight
  const holes = rects.map((r) => `M${r.x},${r.y} h${r.w} v${r.h} h${-r.w} Z`).join(' ')
  const clip = `path(evenodd, "M0,0 H${W} V${H} H0 Z ${holes}")`
  const first = rects[0]
  const noteStyle: React.CSSProperties = locked && first
    ? {
        left: Math.max(12, Math.min(first.x, W - 360)),
        // Below the lowest highlighted control (or above the first one), so a note never covers a control it points at.
        top: Math.max(...rects.map((r) => r.y + r.h)) + 130 > H ? Math.max(12, first.y - 120) : Math.max(...rects.map((r) => r.y + r.h)) + 12,
      }
    : { right: 16, bottom: 16 }

  return createPortal(
    <>
      {locked && (
        <div
          ref={blockerRef}
          aria-hidden
          className={`fixed inset-0 z-[9998] ${rects.length > 0 ? 'bg-black/60' : 'bg-transparent'}`}
          style={{ clipPath: clip, pointerEvents: 'auto' }}
        />
      )}
      {locked && rects.map((r, i) => (
        <div key={i} aria-hidden className="pointer-events-none fixed z-[9998] rounded-[10px] ring-2 ring-[#22d3ee]" style={{ left: r.x, top: r.y, width: r.w, height: r.h }} />
      ))}
      {!quiet && (
        <div
          role="status"
          data-tour="tour-note"
          className="fixed z-[9999] w-[340px] rounded-[12px] bg-[#22d3ee] px-4 py-3 text-sm font-medium leading-snug text-[#06080b] shadow-xl"
          style={{ ...noteStyle, pointerEvents: 'auto' }}
        >
          <p>{failed ? step.failedText ?? 'The test did not pass, so the practice stops here. Leave the tour. You can start it again in Settings → About.' : gaveUp ? 'This step can’t load right now. Wait a moment, or leave the tour and start it again.' : step.text}</p>
          <div className="mt-2 flex items-center justify-between text-xs font-normal text-[#06080b]/70">
            <span>Step {stepIdx + 1} of {steps.length}</span>
            {gaveUp && <Button size="sm" className="bg-[#06080b] text-white hover:bg-[#06080b]/85" onClick={finish}>Leave the tour</Button>}
            {'button' in step.advance && (
              <Button size="sm" className="bg-[#06080b] text-white hover:bg-[#06080b]/85" onClick={advance}>{step.advance.button}</Button>
            )}
          </div>
        </div>
      )}
    </>,
    document.body,
  )
}

export function TourLayer() {
  return (
    <>
      <DemoPicker />
      <TourOverlay />
    </>
  )
}
