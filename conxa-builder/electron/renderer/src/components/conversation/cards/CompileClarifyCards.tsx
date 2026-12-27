import { useEffect, useState } from 'react'
import { ChevronLeft, Pencil } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { flowTestPrepare, getLifecycle } from '@/api/conversationApi'
import { Button } from '@/components/ui/button'
import { CardShell } from '@/components/conversation/parts'
import { StatusGlyph } from '@/components/shell/StatusGlyph'
import type { CardProps } from '@/components/conversation/cards/ChangeAndDraftCards'
import { useThreadStore } from '@/store/threadStore'
import { useConnectionStore } from '@/store/connectionStore'
import { getDemo, isAllowedAnswer } from '@/lib/tourScripts'
import { tourActive, useTourStore } from '@/store/tourStore'
import { useShellData } from '@/hooks/useShellData'
import { cn } from '@/lib/utils'
import type { StatusKind } from '@/lib/status'

const workflowIdOf = (threadId: string) => threadId.replace(/^wf:/, '')
const BILLING_URL = 'https://www.conxa.in/billing'

/** Open Human Edit for this workflow's compiled skill (and come back to the conversation). */
export function useOpenEdit(threadId: string) {
  const navigate = useNavigate()
  const { workflowsById } = useShellData()
  const wf = workflowIdOf(threadId)
  const skillId = workflowsById.get(wf)?.workflow.skill_id
  // `step` (optional) opens the editor on that step. Several callers pass this straight to onClick, so a
  // click event arrives as the argument: anything that is not a number means "no particular step".
  return skillId
    ? (step?: unknown) =>
        navigate(`/edit/${skillId}?from=${encodeURIComponent(`/w/${wf}`)}${typeof step === 'number' ? `&step=${step}` : ''}`)
    : null
}

type StageRow = { key: string; label: string; status: 'pending' | 'running' | 'done' | 'failed'; detail: string }

const STAGE_GLYPH: Record<StageRow['status'], StatusKind> = { pending: 'none', running: 'run', done: 'ok', failed: 'fail' }

/** Compile progress: real stages from the compiler's own events — never an estimated bar. */
export function CompileCard({ threadId, item }: CardProps) {
  const act = useThreadStore((s) => s.act)
  const navigate = useNavigate()
  const offline = useConnectionStore((c) => c.cloud === 'offline')
  const waitingTitle = offline ? 'Waiting for Conxa Cloud — you’re offline' : undefined
  const [showDetails, setShowDetails] = useState(false)
  const state = String(item.state)
  const rows = (Array.isArray(item.rows) ? item.rows : []) as StageRow[]
  const credits = typeof item.credits_left === 'number' ? item.credits_left : null
  const error = typeof item.error === 'string' ? item.error : ''
  const run = (action: string) => act(threadId, String(item.card_id), action)

  if (state === 'queued') {
    return (
      <CardShell
        glyph="run"
        title="Next in line"
        meta={item.position ? `Position ${String(item.position)}` : undefined}
        footer={item.ahead_workflow_id ? <Button variant="outline" size="sm" onClick={() => navigate(`/w/${String(item.ahead_workflow_id)}`)}>Open the other one</Button> : undefined}
      >
        “{String(item.ahead_name ?? 'Another workflow')}” is compiling. Only one compiles at a time — yours starts automatically after it.
      </CardShell>
    )
  }
  if (state === 'out_of_credits') {
    return (
      <CardShell
        glyph="warn"
        title="No builds left"
        footer={
          <>
            <Button variant="brand" size="sm" onClick={() => void window.conxa.openExternal(BILLING_URL)}>Add credits</Button>
            <Button variant="ghost" size="sm" onClick={() => run('compile_later')}>Compile later</Button>
          </>
        }
      >
        Your recording is saved. Compiling resumes when credits are added — nothing is lost.
      </CardShell>
    )
  }
  if (state === 'failed') {
    return (
      <CardShell
        glyph="fail"
        title="Compile didn’t finish"
        footer={
          <>
            <Button variant="outline" size="sm" disabled={offline} title={waitingTitle} onClick={() => run('retry')}>Try again</Button>
            <Button variant="ghost" size="sm" onClick={() => setShowDetails((v) => !v)}>{showDetails ? 'Hide details' : 'Show details'}</Button>
          </>
        }
      >
        <p>Your recording is safe{item.refunded ? ' and no credit was used.' : '.'}</p>
        {showDetails && <p className="mt-2 font-mono text-xs text-[var(--text-meta)]">{error || 'No details were reported.'}</p>}
      </CardShell>
    )
  }
  if (state === 'partial') {
    return (
      <CardShell
        glyph="fail"
        title="Part of the build failed"
        footer={
          <>
            <Button variant="outline" size="sm" disabled={offline} title={waitingTitle} onClick={() => run('retry')}>Build again</Button>
            <Button variant="ghost" size="sm" onClick={() => setShowDetails((v) => !v)}>{showDetails ? 'Hide details' : 'Show details'}</Button>
          </>
        }
      >
        <p>Your workflow is saved, but I couldn’t finish working out what some steps are for. {typeof item.cause === 'string' && item.cause ? item.cause : 'Building again usually fixes it.'}</p>
        {showDetails && <p className="mt-2 whitespace-pre-wrap font-mono text-xs text-[var(--text-meta)]">{error || 'No details were reported.'}</p>}
      </CardShell>
    )
  }
  if (state === 'deferred') {
    return (
      <CardShell glyph="none" title="Compile later" footer={<Button variant="brand" size="sm" disabled={offline} title={waitingTitle} onClick={() => run('retry')}>Compile now</Button>}>
        The recording is saved. Compile it whenever you’re ready.
      </CardShell>
    )
  }
  if (state === 'dismissed') return null

  const running = state === 'running'
  return (
    <CardShell
      glyph={running ? 'run' : 'ok'}
      title={running ? 'Compiling' : 'Compiled'}
      meta={running ? `usually under 2 minutes${credits != null ? ` · Uses 1 build · ${credits} left` : ''}` : credits != null ? `${credits} builds left` : undefined}
    >
      <ol className="space-y-1.5">
        {rows.map((r) => (
          <li key={r.key} className="flex items-start gap-2.5">
            <span className="mt-[3px]"><StatusGlyph kind={STAGE_GLYPH[r.status]} label={r.status} /></span>
            <span className={cn('min-w-0', r.status === 'pending' && 'text-[var(--text-meta)]')}>
              <span className={r.status === 'pending' ? '' : 'text-[var(--text-primary)]'}>{r.label}</span>
              {r.detail && <span className="block text-xs text-[var(--text-meta)]">{r.detail}</span>}
            </span>
          </li>
        ))}
      </ol>
      {running && <p className="mt-3 text-xs text-[var(--text-meta)]">You can leave this screen — the sidebar shows when it’s done.</p>}
    </CardShell>
  )
}

/** `row`: on one card about several steps, the step this choice answers; `group` is what that step is called. */
type Choice = { id: string; label: string; detail?: string; selected?: boolean; row?: string; group?: string; group_detail?: string }

/** One Clarify question. It only shows an answer as applied once the backend has finished applying it. */
export function ClarifyQuestionCard(props: CardProps) {
  // The id is what the previous / next arrows scroll to.
  return <div id={`q-${String(props.item.card_id)}`}><ClarifyQuestionBody {...props} /></div>
}

// The person's ticks per question, kept while the card is remounted (a refused answer rebuilds the card; the ticks
// used to fall back to the pre-ticked defaults, so an option the person had unticked came back, EZ-81).
const tickMemory = new Map<string, Set<string>>()

function ClarifyQuestionBody({ threadId, item }: CardProps) {
  const act = useThreadStore((s) => s.act)
  const choices = (Array.isArray(item.choices) ? item.choices : []) as Choice[]
  const multi = item.multi === true
  const state = String(item.state)
  const [single, setSingle] = useState('')
  const tickKey = `${threadId}:${String(item.card_id)}`
  const [picked, setPicked] = useState<Set<string>>(() => tickMemory.get(tickKey) ?? new Set(choices.filter((c) => c.selected).map((c) => c.id)))
  useEffect(() => {
    if (state === 'answered' || state === 'skipped') tickMemory.delete(tickKey)
    else tickMemory.set(tickKey, picked)
  }, [tickKey, state, picked])
  const [busy, setBusy] = useState(false)
  const [custom, setCustom] = useState('')
  const [own, setOwn] = useState('')
  const [typing, setTyping] = useState(false)
  const [keyed, setKeyed] = useState(false)
  const items = useThreadStore((s) => s.threads[threadId]?.items)
  // During a practice demo only the expected answers can be clicked, so everyone ends with the same workflow. If no
  // option of a question matches, nothing is locked (never leave the person stuck).
  const demoAnswers = useTourStore((s) => (tourActive(s) ? getDemo(s.demo)?.answers : undefined))
  const demoLocked = !!demoAnswers && (multi || choices.some((c) => isAllowedAnswer(demoAnswers, c.label)))
  const qKind = String(item.question_kind ?? '')
  const title = String(item.title ?? '')
  const receipt = typeof item.receipt === 'string' ? item.receipt : ''

  const send = async (action: string, payload?: Record<string, unknown>) => {
    setBusy(true)
    const r = await act(threadId, String(item.card_id), action, payload)
    setBusy(false)
    if (r && r.ok === false && r.message) toast.error(r.message)
  }

  // The typed box is a third option: what the person wants when no option says it. Studio applies a clear option
  // like a click, or proposes a change card below; the backend decides, so a blank answer gets its reason back too.
  const sendOwn = async () => {
    setBusy(true)
    const r = await act(threadId, String(item.card_id), 'own', { custom_text: own })
    setBusy(false)
    // Every other refusal is written on the card itself; these leave the card as it is.
    if (r && r.ok === false && r.message && ['building', 'replaced', 'workflow_changed', 'not_open'].includes(String(r.code))) toast.error(r.message)
  }

  // Questions sit in the thread in order; the arrows move between them. A question that was gone back to and asked
  // again below is history, not a step back.
  const questions = (items ?? []).filter((i) => i.kind === 'card' && i.question_kind && i.state !== 'reverted')
  const at = questions.findIndex((i) => String(i.card_id) === String(item.card_id))
  const prev = at > 0 ? questions[at - 1] : undefined
  const prevId = prev ? String(prev.card_id) : ''
  // Going back to an answered question opens it again, as its pencil does; an open one is only scrolled to.
  const prevReopens = prev?.can_reopen === true && (prev.state === 'answered' || prev.state === 'skipped')
  const goPrev = async () => {
    if (!prevReopens) return void document.getElementById(`q-${prevId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setBusy(true)
    const r = await act(threadId, prevId, 'reopen')
    setBusy(false)
    if (r && r.ok === false && r.message) toast.error(r.message)
  }

  if (state === 'reverted') {
    return null // history only: the question is asked again below, the thread says nothing more (BUILD-117 (11))
  }
  if (state === 'applying') {
    return <div className="flex items-center gap-2.5 text-sm"><StatusGlyph kind="run" /><span className="text-[var(--text-primary)]">{title}</span><span className="text-[var(--text-meta)]">— applying…</span></div>
  }
  if (state === 'answered' || state === 'skipped') {
    return (
      <div className="flex items-start gap-2.5 text-sm">
        <span className="mt-[3px]"><StatusGlyph kind={state === 'answered' ? 'ok' : 'none'} /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[var(--text-primary)]">{title}</p>
          <p className="text-xs text-[var(--text-meta)]">{receipt || (state === 'skipped' ? 'Left as it was' : '')}</p>        </div>
        {item.can_reopen === true && (
          <button
            type="button"
            className="shrink-0 rounded p-1 text-[var(--text-secondary)] hover:bg-white/[0.07] hover:text-[var(--text-primary)]"
            onClick={() => send('reopen')}
            disabled={busy}
            title="Go back to this question and choose again"
            aria-label="Go back to this question and choose again"
          >
            <Pencil className="size-3.5" />
          </button>
        )}
      </div>
    )
  }

  // One card about several steps, each with its own single choice ("How often should each of these happen?").
  const rows = [...new Set(choices.map((c) => c.row).filter(Boolean))]
  const unanswered = rows.filter((r) => !choices.some((c) => c.row === r && picked.has(c.id))).length

  const customText = qKind === 'done_when' ? custom.trim() : ''

  // In a run of questions, picking one answer moves straight on; the last question (or the only one) waits for
  // Continue. A tick-list can't move by itself, so it always has Continue.
  const last = !(Number(item.total) > Number(item.index))
  const pick = async (id: string) => {
    setSingle(id)
    await send('choose', { choice: id })
    setSingle('')
  }
  // One value to tick or not reads as a yes / no question.
  const lone = qKind === 'values' && multi && choices.length === 1 ? choices[0] : undefined
  const canCheck = Array.isArray(item.actions) && item.actions.includes('checked')
  const body = typeof item.body === 'string' ? item.body : ''
  const words = own.trim()
  // Every question must be answered: there is no skip. Typed words win over a pick, so they are never dropped.
  const next = () => {
    if (words) return void sendOwn()
    if (multi) return void send('choose', { selected: [...picked], ...(customText ? { custom_text: customText } : {}) })
    void pick(single)
  }
  const showContinue = last || multi || qKind === 'done_when' || !choices.length || !!words || keyed
  // Only a real mouse click moves on by itself: arrow keys also "click" a radio, with detail 0. It is read on the label
  // because a click on the label's words reaches the radio with detail 0 too. A keyboard user gets Continue instead.
  const onKeys = (e: React.FocusEvent) => { if (e.target.matches(':focus-visible')) setKeyed(true) }
  // A practice demo locks typing, so no box is shown.
  const canType = !demoAnswers && (qKind === 'done_when' || item.can_type !== false)
  const boxOpen = qKind === 'done_when' || typing || !!words || !choices.length
  const option = (on: boolean) => cn('flex cursor-pointer items-start gap-2.5 rounded-[8px] border px-3 py-2', on ? 'border-white/25 bg-white/[0.07]' : 'border-[var(--border-default)] hover:bg-white/[0.04]')

  return (
    <CardShell
      tour="clarify-question"
      title={lone ? (lone.detail && lone.detail !== 'Text' ? `Last time it was “${lone.detail}”. Will it be different next time?` : 'Will this be different each time?') : title}
      meta={lone ? lone.label : undefined}
      footer={
        <>
          <Button variant="ghost" size="sm" disabled={busy || !prevId} onClick={() => void goPrev()}
            title={prevReopens ? 'Go back to the previous question and choose again' : undefined}><ChevronLeft />Back</Button>
          {canType && !boxOpen && <Button variant="ghost" size="sm" onClick={() => setTyping(true)}>Type something else</Button>}
          {canCheck && <Button variant="outline" size="sm" disabled={busy} onClick={() => send('checked')}>I’ve checked it — it’s right</Button>}
          {showContinue && <Button variant="brand" size="sm" className="ml-auto" disabled={busy || (!words && (multi ? unanswered > 0 : !single))} onClick={next}>Continue</Button>}
          {state === 'failed' && typeof item.error === 'string' && <span className="basis-full text-xs text-status-error">✕ {item.error}</span>}
          {typeof item.note === 'string' && item.note && <span className="basis-full text-xs text-[var(--text-meta)]">{item.note}</span>}
        </>
      }
    >
      {body && <p className="mb-3">{body}</p>}
      {lone ? (
        <ul className="space-y-1.5" role="radiogroup" aria-label={title} data-field={lone.label} onFocus={onKeys}>
          {[true, false].map((yes) => (
            <li key={String(yes)}>
              {/* onClick, not onChange: the pre-selected answer must move on too. */}
              <label className={option(picked.has(lone.id) === yes)}
                onClick={(e) => { if (!last && e.detail > 0 && !busy && !demoLocked) void send('choose', { selected: yes ? [lone.id] : [] }) }}>
                <input
                  type="radio"
                  name={String(item.card_id)}
                  className="mt-1 accent-white"
                  checked={picked.has(lone.id) === yes}
                  disabled={busy || demoLocked}
                  onChange={() => setPicked(new Set(yes ? [lone.id] : []))}
                />
                <span className="text-[var(--text-primary)]">{yes ? 'Yes, ask me each time' : 'No, always use this'}</span>
              </label>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="space-y-1.5" role={multi ? 'group' : 'radiogroup'} aria-label={title} onFocus={onKeys}>
          {choices.map((c, i) => {
            const on = multi ? picked.has(c.id) : single === c.id
            return (
              <li key={c.id}>
                {c.row && c.row !== choices[i - 1]?.row && (
                  <p className={cn('mb-1.5', i > 0 && 'mt-4')}>
                    <span className="block font-medium text-[var(--text-primary)]">{c.group}</span>
                    {c.group_detail && <span className="block text-xs text-[var(--text-meta)]">{c.group_detail}</span>}
                  </p>
                )}
                <label className={option(on)}
                  onClick={(e) => { if (!multi && !last && e.detail > 0 && !busy && !(demoLocked && !isAllowedAnswer(demoAnswers ?? [], c.label))) void pick(c.id) }}>
                  <input
                    type={multi && !c.row ? 'checkbox' : 'radio'}
                    name={c.row ? `${String(item.card_id)}:${c.row}` : String(item.card_id)}
                    aria-label={c.group ? `${c.group}: ${c.label}` : undefined}
                    className="mt-1 accent-white"
                    checked={on}
                    disabled={busy || (demoLocked && (multi || !isAllowedAnswer(demoAnswers ?? [], c.label)))}
                    onChange={() => {
                      if (!multi) return setSingle(c.id)
                      setPicked((prev) => {
                        const next = new Set(prev)
                        if (c.row) return new Set([...[...next].filter((id) => choices.find((x) => x.id === id)?.row !== c.row), c.id])
                        if (next.has(c.id)) next.delete(c.id)
                        else next.add(c.id)
                        return next
                      })
                    }}
                  />
                  <span className="min-w-0">
                    <span className="block text-[var(--text-primary)]">{c.label}</span>
                    {c.detail && <span className="block text-xs text-[var(--text-meta)]">{c.detail}</span>}
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      )}
      {canType && boxOpen && (
        <input
          type="text"
          autoFocus={typing}
          maxLength={500} // the most any answer may be; screen words over 120 get a reason from the backend, not a silent cut
          value={qKind === 'done_when' ? custom : own}
          disabled={busy}
          onChange={(e) => (qKind === 'done_when' ? setCustom(e.target.value) : setOwn(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void (qKind === 'done_when' ? next() : sendOwn())
          }}
          aria-label={qKind === 'done_when' ? 'Words you see on screen when it works, then press Enter' : 'Something else, then press Enter'}
          placeholder={qKind === 'done_when' ? 'Words you see on screen when it works…' : 'Something else…'}
          className="mt-3 w-full rounded-[8px] border border-[var(--border-default)] bg-transparent px-3 py-2 text-sm text-[var(--text-primary)]"
        />
      )}
    </CardShell>
  )
}

type Summary = {
  name: string
  version: number
  recorded_actions: number
  steps: number
  added_steps: number
  inputs: number
  uncertain: number
  step_names: string[]
  /** Per step: its action, so a run of scrolls shows as one line. Display only. */
  step_kinds?: string[]
  /** Per step: the index of the action that caused it (a download, a new tab), or null. Display only. */
  step_parents?: (number | null)[]
  /** Plain-words checks per step, shown as sub-steps (a, b, c) under their action. */
  step_checks?: string[][]
  done_when: string[]
  goal?: string
  input_names?: string[]
  queued?: number
  /** Things the harness was sure about, so it did not ask; say "ask me" to be asked them. */
  assumptions?: { qid: string; title: string; default: string }[]
  /** "Does this cover everything?" was answered "No, a part is missing". */
  missing_part?: boolean
}

/** The workflow as it stands. The counts add up across screens: compiled + added = steps now. */
export function WorkflowSummaryCard({ threadId, item }: CardProps) {
  const openEdit = useOpenEdit(threadId)
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const s = item.summary as Summary
  const compiled = s.steps - s.added_steps
  const [expanded, setExpanded] = useState(false)
  const checkCount = (s.step_checks ?? []).reduce((n, c) => n + c.length, 0)
  // Scrolls kept apart for the run (a list may load at each pause) read as one line here (UX-10).
  const rows: { from: number; to: number }[] = []
  s.step_names.forEach((_, i) => {
    const last = rows[rows.length - 1]
    if (last && s.step_kinds?.[i] === 'scroll' && s.step_kinds[last.to] === 'scroll') last.to = i
    else rows.push({ from: i, to: i })
  })
  const shown = expanded ? rows : rows.slice(0, 6)
  const wf = workflowIdOf(threadId)
  const lifecycleQ = useQuery({ queryKey: ['lifecycle', wf], queryFn: () => getLifecycle(wf), retry: false })
  // Same rule as the action strip: no Test it while the lifecycle says a test isn't allowed.
  const canTest = !lifecycleQ.data || lifecycleQ.data.lifecycle.allowed_actions.includes('test')

  const test = async () => {
    setBusy(true)
    try {
      await flowTestPrepare(wf)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      qc.invalidateQueries({ queryKey: ['lifecycle', wf] })
    }
  }

  return (
    <CardShell
      title={s.name}
      meta={`draft ${s.version}`}
      footer={
        <>
          {canTest && <Button variant="brand" size="sm" data-tour="test-it" disabled={busy} onClick={test}>Test it</Button>}
          {s.missing_part && openEdit && <Button variant="outline" size="sm" onClick={openEdit}>Add the missing part</Button>}
          {s.uncertain > 0 && openEdit && (
            <Button variant="outline" size="sm" onClick={openEdit}>
              Review the {s.uncertain} uncertain step{s.uncertain === 1 ? '' : 's'}
            </Button>
          )}
        </>
      }
    >
      {s.goal && <p className="mb-2 text-[var(--text-primary)]">{s.goal}</p>}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-medium text-[var(--text-secondary)]">
          {s.input_names && s.input_names.length ? 'Inputs you’ll provide:' : 'No inputs — runs the same every time.'}
        </span>
        {(s.input_names ?? []).map((n) => (
          <span key={n} title={n} className="rounded-full border border-[var(--border-default)] px-2.5 py-0.5 text-sm font-medium text-[var(--text-primary)]">
            {n.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())}
          </span>
        ))}
      </div>
      <ol className="space-y-1">
        {shown.map(({ from, to }) => {
          const checks = [...new Set((s.step_checks ?? []).slice(from, to + 1).flat())]
          return (
            <li key={from}>
              <div className="flex gap-2">
                <span className="w-5 shrink-0 text-right tabular-nums text-[var(--text-meta)]">{from + 1}</span>
                <span className="text-[var(--text-primary)]">
                  {to > from ? `Scroll down the page (${to - from + 1} times)` : s.step_names[from]}
                </span>
              </div>
              {checks.map((c, j) => (
                <div key={j} className="flex gap-2 pl-7 text-[var(--text-secondary)]">
                  <span className="shrink-0 tabular-nums text-[var(--text-meta)]">✓ {from + 1}{String.fromCharCode(97 + j)}</span>
                  <span>Check that {c}</span>
                </div>
              ))}
            </li>
          )
        })}
        {rows.length > 6 && (
          <li className="pl-7 text-xs">
            <button type="button" className="text-[var(--text-meta)] underline-offset-2 hover:text-[var(--text-primary)] hover:underline"
              aria-expanded={expanded} onClick={() => setExpanded((v) => !v)}>
              {expanded ? 'Show fewer' : `and ${rows.length - 6} more`}
            </button>
          </li>
        )}
      </ol>
      <p className="mt-3 text-xs text-[var(--text-meta)]">
        {s.steps} steps{s.added_steps > 0 ? ` (${compiled} compiled + ${s.added_steps} added)` : s.added_steps < 0 ? ` (${compiled} compiled, ${-s.added_steps} fewer after your answers)` : ''}{checkCount ? ` · ${checkCount} check${checkCount === 1 ? '' : 's'}` : ''}{s.done_when.length ? ` · Done when ${s.done_when.join(' and ')}` : ''}
        {s.queued ? ` · ${s.queued} thing${s.queued === 1 ? '' : 's'} I was sure about (say “ask me” to check)` : ''}
      </p>
      {s.assumptions && s.assumptions.length > 0 && (
        <div className="mt-2 text-xs text-[var(--text-meta)]">
          <p className="font-medium text-[var(--text-secondary)]">Left as the compiler had it</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {s.assumptions.map((a) => (
              <li key={a.qid}>{a.title}{a.default ? ` — ${a.default}` : ''}</li>
            ))}
          </ul>
        </div>
      )}
    </CardShell>
  )
}

/** Offer to record the other way a popup decision can go. Optional: skipping leaves the workflow as it is. */
export function ForkVariantCard({ threadId, item }: CardProps) {
  const act = useThreadStore((s) => s.act)
  const [busy, setBusy] = useState(false)
  const state = String(item.state)
  const title = String(item.title ?? 'the popup')

  const send = async (action: string) => {
    setBusy(true)
    const r = await act(threadId, String(item.card_id), action)
    setBusy(false)
    if (r && r.ok === false && r.message) toast.error(r.message)
  }

  if (state === 'skipped') {
    return <div className="flex items-center gap-2.5 text-sm"><StatusGlyph kind="none" /><span className="text-[var(--text-secondary)]">Didn’t record the case without “{title}”.</span></div>
  }
  if (state === 'recording') {
    return <div className="flex items-center gap-2.5 text-sm"><StatusGlyph kind="run" /><span className="text-[var(--text-primary)]">Recording the case without “{title}”…</span></div>
  }
  return (
    <CardShell
      glyph="warn"
      title={`Record what happens when “${title}” does NOT appear?`}
      meta="Optional"
      footer={
        <>
          <Button variant="brand" size="sm" disabled={busy} onClick={() => send('record')}>Record it now</Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => send('skip')}>Skip</Button>
        </>
      }
    >
      <p className="leading-[1.6]">
        First make it so the popup won’t show, for example by uploading a file that isn’t in the folder yet. I’ll compare it with your first
        recording, which stays exactly as it is. If you skip, the workflow just carries on when the popup doesn’t show.
      </p>
    </CardShell>
  )
}
