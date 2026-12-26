import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, MousePointer2 } from 'lucide-react'
import { AssistantMessage, UserMessage } from '@/components/conversation/parts'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { chatScene, guideSteps, sceneAt, type ChatScene } from '@/lib/tourScripts'
import { useTourStore } from '@/store/tourStore'

/** A number that climbs by one every ``ms`` while ``on``, up to ``max``. */
function useTicks(on: boolean, ms: number, max: number) {
  const [n, setN] = useState(0)
  useEffect(() => {
    if (!on) return
    const t = window.setInterval(() => setN((v) => Math.min(v + 1, max)), ms)
    return () => window.clearInterval(t)
  }, [on, ms, max])
  return n
}

/** The browser Conxa opens, drawn: a pointer moves from box to box, types, presses, and the job ends. */
function PracticeBrowser({ scene, tick }: { scene: ChatScene; tick: number }) {
  const { typed, active, pressed, done } = sceneAt(scene, tick)
  const page = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ x: 0, y: 0 })
  useLayoutEffect(() => {
    const el = page.current?.querySelector<HTMLElement>(`[data-spot="${active}"]`)
    if (el) setAt({ x: el.offsetLeft + el.offsetWidth - 28, y: el.offsetTop + el.offsetHeight / 2 })
  }, [active])
  return (
    <div data-tour="chat-browser" style={{ animation: 'conxa-pop-in 300ms ease-out' }}
      className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[12px] border border-[var(--border-default)] bg-white text-[#111]">
      <div className="flex items-center gap-1.5 border-b border-black/10 bg-[#eee] px-3 py-2">
        {['#ff5f57', '#febc2e', '#28c840'].map((c) => <span key={c} className="size-2.5 rounded-full" style={{ background: c }} />)}
        <span className="ml-2 flex-1 truncate rounded-md bg-white px-2 py-0.5 text-xs text-black/60">practice company · {scene.app.toLowerCase()}</span>
      </div>
      <div ref={page} className="relative space-y-3 overflow-y-auto p-5">
        <p className="text-base font-semibold">{scene.app}</p>
        {scene.fields.map(([label, value], i) => (
          <div key={label} className="space-y-1">
            <p className="text-xs text-black/60">{label}</p>
            <p data-spot={i} className={`h-8 rounded-md border px-2 py-1 text-sm ${active === i ? 'border-[#2563eb] ring-2 ring-[#2563eb]/30' : 'border-black/20'}`}>
              {value.slice(0, typed[i])}
            </p>
          </div>
        ))}
        <div className="flex flex-wrap gap-2 pt-1">
          {scene.presses.map((label, i) => (
            <span key={label} data-spot={scene.fields.length + i}
              className={`rounded-md px-3 py-1.5 text-sm font-medium transition-all ${
                i < pressed ? 'bg-emerald-600 text-white' : active === scene.fields.length + i ? 'scale-95 bg-[#1d4ed8] text-white' : 'bg-black/10'}`}>
              {label}
            </span>
          ))}
        </div>
        {done && <p role="status" className="rounded-md bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700">✓ {scene.result}</p>}
        {!done && (
          <MousePointer2 aria-hidden className="pointer-events-none absolute left-0 top-0 size-5 fill-black text-white drop-shadow motion-safe:transition-transform motion-safe:duration-500"
            style={{ transform: `translate(${at.x}px, ${at.y}px)` }} />
        )}
      </div>
    </div>
  )
}

/**
 * The Chat tab during a guide, played like a real chat. All of it is pretend: no chat is saved, no model is asked,
 * nothing runs, and the page says so. Where it stands is the guide's step, so only the person's own clicks move it.
 */
export function PracticeChat() {
  const demo = useTourStore((s) => s.demo)
  const at = useTourStore((s) => guideSteps(s.demo)[s.step]?.id)
  const scene = chatScene(demo)
  const sent = at !== 'chat-send'
  const running = sent && at !== 'chat-run'
  const letters = useTicks(!sent, 45, scene.ask.length)
  const thinking = useTicks(sent, 300, 4) < 4
  const tick = useTicks(running, 70, 1000)
  const done = running && sceneAt(scene, tick).done
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }) }, [thinking, running, done])

  return (
    <div className="flex h-full min-h-0 gap-4 p-4">
      <div className="mx-auto flex min-h-0 w-full min-w-0 max-w-[560px] flex-col gap-3">
        <p className="self-center rounded-full border border-[#22d3ee]/40 px-3 py-1 text-xs text-[#22d3ee]">
          Practice chat. Nothing really runs here.
        </p>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="flex min-h-full flex-col justify-end gap-4">
            {!sent && <h2 className="my-auto text-center text-[2rem] font-semibold text-[var(--text-primary)]">What do you need done?</h2>}
            {sent && <UserMessage text={scene.ask} />}
            {sent && thinking && (
              <p role="status" aria-label="Conxa is thinking" className="ml-9 flex gap-1">
                {[0, 1, 2].map((i) => <span key={i} className="size-1.5 rounded-full bg-[var(--text-meta)] motion-safe:animate-bounce" style={{ animationDelay: `${i * 120}ms` }} />)}
              </p>
            )}
            {sent && !thinking && (
              <>
                <AssistantMessage text={`I can run ${scene.name} for you. I filled in the details.`} />
                <div data-tour="chat-card" className="ml-9 space-y-3 rounded-[10px] border border-white/[0.08] p-4">
                  {!running ? (
                    <>
                      {scene.fields.map(([label, value]) => (
                        <label key={label} className="block space-y-1 text-sm text-[#a3a3a3]">
                          <span>{label}</span>
                          <Input readOnly value={value} />
                        </label>
                      ))}
                      <Button variant="brand" size="sm" data-tour="chat-run">Run now</Button>
                    </>
                  ) : (
                    <p role="status" className={`flex items-center gap-2 text-sm font-medium ${done ? 'text-emerald-400' : 'text-[var(--text-primary)]'}`}>
                      {done ? <Check className="size-4" /> : <span className="size-2 rounded-full bg-[#22d3ee] motion-safe:animate-pulse" />}
                      {done ? `Done. ${scene.result}.` : `Running ${scene.name}…`}
                    </p>
                  )}
                </div>
                {done && <AssistantMessage text="That was practice, so nothing really ran." />}
              </>
            )}
            <div ref={end} />
          </div>
        </div>
        <div className="flex items-center gap-2 rounded-[12px] border border-[var(--border-default)] bg-[var(--bg-surface)] p-2">
          <input
            readOnly
            aria-label="Your message"
            value={sent ? '' : scene.ask.slice(0, letters)}
            placeholder="What do you need done?"
            className="min-w-0 flex-1 bg-transparent px-2 text-sm text-[var(--text-primary)] outline-none"
          />
          <Button variant="brand" size="sm" data-tour="chat-send" disabled={sent || letters < scene.ask.length}>Send</Button>
        </div>
      </div>
      {running && <div className="flex min-h-0 w-1/2 flex-col pt-10"><PracticeBrowser scene={scene} tick={tick} /></div>}
    </div>
  )
}
