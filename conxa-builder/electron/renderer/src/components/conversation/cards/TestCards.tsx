import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import {
  flowApprove,
  flowInvestigate,
  flowAutofixStop,
  flowTestDecision,
  flowSignInThenTest,
  flowTestPrepare,
  flowTestRun,
  flowTestStop,
  getLifecycle,
} from '@/api/conversationApi'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CardShell, Docked, Disclosure } from '@/components/conversation/parts'
import { StatusGlyph } from '@/components/shell/StatusGlyph'
import { useOpenEdit } from '@/components/conversation/cards/CompileClarifyCards'
import type { CardProps } from '@/components/conversation/cards/ChangeAndDraftCards'
import type { StatusKind } from '@/lib/status'
import { cn } from '@/lib/utils'
import { tourActive, useTourStore } from '@/store/tourStore'
import { APPS_KEY } from '@/store/applicationsStore'
import { useBrowserStore } from '@/store/browserStore'
import { SavedFile } from '@/components/myWorkflows/SavedFile'
import { OutputsView } from '@/components/myWorkflows/RunOutputs'
import type { Often } from '@/api/myWorkflowsApi'
import { OftenPicker, PopupFields } from '@/components/myWorkflows/RunQuestion'
import type { PopupField } from '@/api/myWorkflowsApi'

const workflowIdOf = (threadId: string) => threadId.replace(/^wf:/, '')
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e))
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`
// A table column's id in everyday words ("first_name" → "first name").
const columnWords = (c: string) => c.replace(/_/g, ' ')
// One line for the summary of what a test ran with: a long value or a whole table is cut, never pasted in full.
const shortValue = (v: string) => {
  const one = v.replace(/\s+/g, ' ').trim()
  return one.length > 80 ? `${one.slice(0, 77)}… (${v.length.toLocaleString()} characters)` : one
}

/** Run a command; say so if it fails, and refresh what the shell shows either way. */
function useAction(threadId: string) {
  const qc = useQueryClient()
  const [busy, setBusy] = useState(false)
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      toast.error(errMsg(e))
    } finally {
      setBusy(false)
      const wf = workflowIdOf(threadId)
      qc.invalidateQueries({ queryKey: ['lifecycle', wf] })
      qc.invalidateQueries({ queryKey: ['lifecycles'] })
      qc.invalidateQueries({ queryKey: ['workflows'] })
      void qc.invalidateQueries({ queryKey: APPS_KEY })   // and its apps are now this person's to sign in to
      qc.invalidateQueries({ queryKey: ['my-workflows'] })   // Approve puts the workflow on this computer: its list is 5 minutes stale otherwise (EZ-35)
    }
  }
  return { busy, run }
}

type InputSpec = { id: string; label: string; type: string; options: string[]; required: boolean; value: string | number | boolean; suspect?: boolean; columns?: string[]; secret?: boolean; file?: boolean }

/** Test inputs: fill them in the way a real request would, then run. Nothing is published by a test. */
export function TestInputsCard({ threadId, item }: CardProps) {
  const wf = workflowIdOf(threadId)
  const { busy, run } = useAction(threadId)
  const specs = (Array.isArray(item.inputs) ? item.inputs : []) as InputSpec[]
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(specs.map((s) => [s.id, String(s.value ?? '')])))
  const guard = item.guard !== false
  const showBrowser = item.show_browser !== false
  const aiSteps = Number(item.agent_step_count ?? 0)
  const [tried, setTried] = useState(false)
  // A one-line box drops line breaks without a word, so text with more than one line gets a box that keeps them.
  const [multiline, setMultiline] = useState<Record<string, boolean>>(() => Object.fromEntries(specs.map((s) => [s.id, String(s.value ?? '').includes('\n')])))
  const toLines = (id: string, box: HTMLInputElement, text: string) => {
    const cur = values[id] ?? ''
    const next = cur.slice(0, box.selectionStart ?? cur.length) + text.replace(/\r\n?/g, '\n') + cur.slice(box.selectionEnd ?? cur.length)
    setValues((v) => ({ ...v, [id]: next }))
    setMultiline((m) => ({ ...m, [id]: true }))
  }
  // A person should never have to type a full path: pick the file, or a folder to send every file in it.
  const browse = async (id: string, directory: boolean) => {
    const picked = await window.conxa.pickFile({ directory })
    if (picked?.[0]) setValues((v) => ({ ...v, [id]: picked[0] }))
  }
  const state = String(item.state)
  const missing = specs.filter((s) => s.required && !(values[s.id] ?? '').trim())
  // The backend refuses a test while a reply is still being written (it may suggest a change). Say so on the card instead
  // of a button that looks ready and a refusal that only flashes by (MD-02).
  const lifecycleQ = useQuery({ queryKey: ['lifecycle', wf], queryFn: () => getLifecycle(wf), retry: false })
  const notYet = lifecycleQ.data && !lifecycleQ.data.lifecycle.allowed_actions.includes('test') ? lifecycleQ.data.lifecycle.note : ''

  if (state !== 'open') {
    return (
      <div className="flex items-center gap-2.5 text-sm">
        <StatusGlyph kind={state === 'submitted' ? 'ok' : 'none'} />
        <span className="text-[var(--text-primary)]">Test inputs</span>
        <span className="text-[var(--text-meta)]">· {specs.map((s) => `${s.label}: ${s.secret && values[s.id] ? '••••••' : shortValue(values[s.id] ?? '') || '—'}`).join(' · ')}</span>
      </div>
    )
  }

  return (
    <CardShell
      title="Test inputs"
      meta={`from this workflow’s ${plural(specs.length, 'input')} · draft ${String(item.version ?? '')}`}
      footer={
        <>
          <Button
            variant="brand"
            size="sm"
            data-tour="test-run"
            disabled={busy || Boolean(notYet)}
            onClick={() => {
              if (!missing.length) return void run(() => flowTestRun(wf, String(item.card_id), values, guard, showBrowser, aiSteps > 0))
              setTried(true)
              document.getElementById(`ti-${missing[0].id}`)?.focus()   // brings the first empty box into view (T-UX-36)
            }}
          >
            Run test
          </Button>
          <span className="text-xs text-[var(--text-meta)]" role={notYet ? 'status' : undefined}>
            {notYet ? `Not yet: ${notYet}.` : Number(item.irreversible_count) > 0
              ? `Builds a fresh test copy first (a few seconds). This test can really do something that can’t be undone${guard ? ', and you’ll be asked before it happens.' : ' and will not ask first.'}`
              : 'Builds a fresh test copy first (a few seconds). Tests don’t publish anything.'}
          </span>
        </>
      }
    >
      <div className="space-y-3">
        {specs.length === 0 && <p className="text-[var(--text-meta)]">This workflow has no inputs to fill in.</p>}
        {specs.map((s) => {
          const bad = tried && s.required && !(values[s.id] ?? '').trim()
          return (
            <div key={s.id}>
              <label htmlFor={`ti-${s.id}`} className="text-sm text-[var(--text-primary)]">{s.label}</label>
              <span className="ml-2 text-xs text-[var(--text-meta)]">{s.columns ? 'Table' : s.file ? 'File' : s.type === 'date' ? 'Date' : s.options.length ? 'Choice' : s.secret ? 'Hidden' : 'Text'} · {s.required ? 'required' : 'optional'}</span>
              {s.columns ? (
                <>
                  <textarea
                    id={`ti-${s.id}`}
                    rows={4}
                    value={values[s.id] ?? ''}
                    placeholder={s.columns.map(columnWords).join(' | ')}
                    onChange={(e) => setValues((v) => ({ ...v, [s.id]: e.target.value }))}
                    aria-invalid={bad}
                    className="mt-1 w-full rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-raised)] px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand/55"
                  />
                  <p className="mt-1 text-xs text-[var(--text-meta)]">One row per line, with {s.columns.map(columnWords).join(' | ')} separated by |. The workflow repeats once per row.</p>
                </>
              ) : multiline[s.id] && !s.secret ? (
                <>
                  <textarea
                    id={`ti-${s.id}`}
                    rows={4}
                    autoFocus
                    value={values[s.id] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [s.id]: e.target.value }))}
                    aria-invalid={bad}
                    className="mt-1 w-full rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-raised)] px-3 py-2 font-mono text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand/55"
                  />
                  <p className="mt-1 text-xs text-[var(--text-meta)]">This has more than one line. The line breaks are kept and typed as they are.</p>
                </>
              ) : s.options.length > 0 ? (
                <select
                  id={`ti-${s.id}`}
                  value={values[s.id] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [s.id]: e.target.value }))}
                  className="mt-1 h-9 w-full rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-raised)] px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand/55"
                >
                  <option value="">—</option>
                  {s.options.map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : (
                <Input
                  id={`ti-${s.id}`}
                  type={s.secret ? 'password' : 'text'}
                  autoComplete={s.secret ? 'off' : undefined}
                  value={values[s.id] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [s.id]: e.target.value }))}
                  onPaste={(e) => {
                    const text = e.clipboardData.getData('text')
                    if (s.secret || !/[\r\n]/.test(text)) return
                    e.preventDefault()
                    toLines(s.id, e.currentTarget, text)
                  }}
                  onKeyDown={(e) => {
                    // Shift+Enter starts a new line, as in the chat box.
                    if (s.secret || e.key !== 'Enter' || !e.shiftKey || e.nativeEvent.isComposing) return
                    e.preventDefault()
                    toLines(s.id, e.currentTarget, '\n')
                  }}
                  aria-invalid={bad}
                  className="mt-1 font-mono text-sm"
                />
              )}
              {s.file && (
                <>
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" onClick={() => void browse(s.id, false)}>Choose file</Button>
                    <Button type="button" variant="outline" size="sm" onClick={() => void browse(s.id, true)}>Choose folder</Button>
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-meta)]">A folder uploads every file in it, where the page accepts many files.</p>
                </>
              )}
              {bad && <p className="mt-1 text-xs text-status-error">✕ Required — the workflow {s.file ? 'uploads this' : 'types this in'}.</p>}
              {s.suspect && <p className="mt-1 text-xs text-[var(--text-meta)]">The last test couldn’t find what this points to — check the value.</p>}
            </div>
          )
        })}

        {aiSteps > 0 && (
          <p className="text-xs text-[var(--text-meta)]">This workflow has {plural(aiSteps, 'part')} the AI agent does on its own. The test uses AI credits.</p>
        )}

      </div>
    </CardShell>
  )
}

type Row = { index: number; name: string; status: 'running' | 'done' | 'failed'; destructive?: boolean; nested?: boolean }
// What the runtime proved for each step (Proof of Done), in everyday words. Unknown verdicts show as sent.
type ProofStep = { index?: number; intent: string; verdict: string; rung?: string | null; saw?: string }
const PROOF_WORDS: Record<string, string> = {
  proven: 'confirmed',
  still_working: 'still working when the test moved on',
  couldnt_confirm: 'couldn’t confirm it finished',
  partly_done: 'only partly done',
  blocked: 'waiting on a question',
  failed_nothing_happened: 'didn’t work',
  failed_may_have_happened: 'may or may not have worked',
}
const ROW_GLYPH: Record<Row['status'], StatusKind> = { running: 'run', done: 'ok', failed: 'fail' }

/** One test attempt, from start to result. Pauses, failures and passes are all states of this one card. */
export function TestRunCard({ threadId, item }: CardProps) {
  const [popupText, setPopupText] = useState<Record<string, string>>({})
  const [often, setOften] = useState<Often>('sometimes')
  const wf = workflowIdOf(threadId)
  const { busy, run } = useAction(threadId)
  const lifecycleQ = useQuery({ queryKey: ['lifecycle', workflowIdOf(threadId)], queryFn: () => getLifecycle(workflowIdOf(threadId)), retry: false })
  // An old proposed change still waiting used to make Approve do nothing (T-BUG-36): the button says it dismisses it.
  const changeWaiting = lifecycleQ.data?.lifecycle.substate === 'change_pending'
  const [ticked, setTicked] = useState<string[]>([])
  const touring = useTourStore((s) => tourActive(s))
  const state = String(item.state)
  const rows = (Array.isArray(item.rows) ? item.rows : []) as Row[]
  const attempt = Number(item.attempt ?? 1)
  const auto = item.auto === true
  const total = typeof item.step_total === 'number' ? item.step_total : null
  const cardId = String(item.card_id)
  const secs = Number(item.seconds ?? 0)
  const clock = secs ? `${Math.floor(secs / 60)} min ${String(secs % 60).padStart(2, '0')} s` : ''

  const rowList = (
    <ol className="space-y-1">
      {rows.map((r) => (
        <li key={r.index} className={cn('flex items-start gap-2.5', r.nested && 'pl-5')}>
          <span className="mt-[3px]"><StatusGlyph kind={ROW_GLYPH[r.status]} /></span>
          <span className={cn('min-w-0', r.status === 'failed' ? 'text-status-error' : r.nested ? 'text-[var(--text-secondary)]' : 'text-[var(--text-primary)]')}>
            {r.nested && <span aria-hidden className="mr-1 text-[var(--text-meta)]">↳</span>}{r.name}
          </span>
        </li>
      ))}
    </ol>
  )

  if (state === 'running') {
    // The engine opened a sign-in window and is waiting for the person (EZ-24): say which app, not "Getting ready".
    const signIn = Array.isArray(item.waiting_sign_in) ? (item.waiting_sign_in as { name: string; host?: string }[]) : null
    const yours = item.waiting_you === true
    const signInWhere = signIn?.length ? signIn.map((a) => (a.host ? `${a.name} (${a.host})` : a.name)).join(' and ') : 'the app'
    return (
      <CardShell
        glyph="run"
        title={auto ? `Re-testing · attempt ${attempt}` : 'Test running'}
        meta={`${signIn ? 'Waiting for you to sign in' : yours ? 'Waiting for you' : !rows.length ? 'Getting ready' : total ? `Step ${rows.length} of ${total}` : `${plural(rows.length, 'step')} so far`}`}
        footer={<Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => flowTestStop(wf))}>Stop test</Button>}
      >
        {signIn && <p role="status" className="text-[var(--text-secondary)]">Please sign in to {signInWhere} in the browser window that just opened. The test carries on by itself when you are done.</p>}
        {yours && <p role="status" className="text-[var(--text-secondary)]">Waiting for you: do your part in the window on the right, then press Done there.</p>}
        {!signIn && !rows.length && <p role="status" className="text-[var(--text-secondary)]">Building a fresh test copy and opening the page. This can take a minute.</p>}
        {rowList}
      </CardShell>
    )
  }

  // While it waits, the question sits above the message box and the steps stay here.
  const paused = <CardShell glyph="run" title="Test paused" meta={`${plural(rows.filter((r) => r.status === 'done').length, 'step')} passed`}>{rowList}</CardShell>

  if (state === 'waiting_guard' || state === 'waiting_confirm') {
    const confirm = state === 'waiting_confirm'
    return (
      <>
      {paused}
      <Docked>
      <CardShell
        glyph="warn"
        title={confirm ? 'A person needs to confirm' : `Paused before “${String(item.paused_before ?? 'a step')}”`}
        meta={confirm ? undefined : `${plural(Number(item.ran ?? 0), 'step')} passed`}
        footer={
          <>
            <Button variant="brand" size="sm" disabled={busy} onClick={() => run(() => flowTestDecision(wf, confirm ? 'yes' : 'run_rest'))}>
              {confirm ? 'Yes, go ahead' : item.remaining ? `Run the last ${String(item.remaining)} for real` : 'Run it for real'}
            </Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => flowTestDecision(wf, 'end_here'))}>End the test here</Button>
          </>
        }
      >
        {confirm
          ? <p>{String(item.prompt ?? 'The workflow asks for a person’s OK before a step that can’t be undone.')}</p>
          : <p>The next steps can’t be undone, so the re-test waits for you. Nothing has been sent or changed yet.</p>}
        {!confirm && Array.isArray(item.about_to_send) && item.about_to_send.length > 0 && (
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 text-xs">
            {(item.about_to_send as { label: string; value: string }[]).map((v) => (
              <div key={v.label} className="contents"><dt className="text-[var(--text-meta)]">{v.label}</dt><dd className="min-w-0 break-words text-[var(--text-primary)]">{v.value}</dd></div>
            ))}
          </dl>
        )}
        {!confirm && item.same_as_last === true && <p className="mt-2 text-xs text-status-warn">▲ The last test used these same values, so this may save the same thing twice.</p>}
      </CardShell>
      </Docked>
      </>
    )
  }

  if (state === 'waiting_fork') {
    // A popup the workflow can't decide for itself (an unreviewed Replace/Delete, "ask me", or one it
    // was never taught). Only a person answers this; the choices are exactly what the page offered.
    const fork = (item.fork ?? {}) as { title?: string; message?: string; suggested?: string | null; native?: boolean; unknown?: boolean; fields?: PopupField[]; choices?: { id: string; label: string; role?: string }[] }
    const choices = (fork.choices ?? []).filter((c) => c.id !== '__stop__' || /^(element_|pick_)/.test(String((fork as { reason?: string }).reason ?? '')))
    // The page's own OK/Cancel box has no title of its own ("confirm"): say what it is, and show its words below.
    return (
      <>
      {paused}
      <Docked>
      <CardShell
        glyph="warn"
        title={fork.title || (fork.native ? 'The page is asking you: OK or Cancel?' : 'The page needs your decision')}
        lead={fork.message ? (fork.native ? `“${fork.message}”` : fork.message) : undefined}
        meta={`Paused · ${plural(rows.filter((r) => r.status === 'done').length, 'step')} passed`}
        footer={
          <>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => run(() => flowTestDecision(wf, 'end_here'))}>End the test here</Button>
            <span className="text-xs text-[var(--text-meta)]">
              {fork.native ? 'Conxa never answers this for you. Your choice is pressed on the page.' : 'The test waits on the page. Nothing more is done until you answer.'}
            </span>
          </>
        }
      >
        {fork.fields?.length ? <div className="mb-3"><PopupFields fields={fork.fields} values={popupText} onChange={setPopupText} /></div> : null}
        {fork.unknown && !fork.native && <div className="mb-3"><OftenPicker value={often} onChange={setOften} /></div>}
        <ul className="space-y-1.5" role="radiogroup" aria-label={fork.title || 'Choose'}>
          {choices.map((c) => (
            <li key={c.id}>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-[8px] border border-[var(--border-default)] px-3 py-2 hover:bg-white/[0.04]">
                <input
                  type="radio"
                  name={String(item.card_id)}
                  className="mt-1 accent-white"
                  checked={false}
                  disabled={busy}
                  onChange={() => run(() => flowTestDecision(wf, `fork:${c.id}`, fork.fields?.length ? popupText : undefined, fork.unknown && !fork.native ? often : undefined))}
                />
                <span className="min-w-0">
                  <span className="block text-[var(--text-primary)]">{c.label}</span>
                  {c.role === 'consequential' && <span className="block text-xs text-[var(--text-meta)]">{/\b(send|submit|post)\b/i.test(c.label) ? 'Sends this' : 'Changes or removes data'}</span>}
                  {c.id === fork.suggested && <span className="block text-xs text-[var(--text-meta)]">What you chose when recording</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
        {fork.unknown && !fork.native && <p className="mt-2 text-xs text-[var(--text-meta)]">Unless you pick “Just once”, your answer is added to the workflow.</p>}
      </CardShell>
      </Docked>
      </>
    )
  }

  if (state === 'failed') {
    // "Couldn't confirm" and "Partly done" are not ordinary failures: the work may have happened, so the
    // card says that instead of "failed", and never claims nothing was saved.
    const outcome = String(item.outcome ?? '')
    const unsure = outcome === 'couldnt_confirm' || outcome === 'partly_done'
    // Not a result about the workflow: the test never ran, or its browser could not be trusted. Never "failed".
    const notAResult = outcome === 'couldnt_run' || outcome === 'package_build'
    const unsureTitle = outcome === 'partly_done' ? 'Only part of it was done' : 'Couldn’t confirm it worked'
    const changed = (Array.isArray(item.changed_steps) ? item.changed_steps : []).map(String)
    return (
      <CardShell
        tour="test-failed"
        glyph={unsure || notAResult ? 'warn' : 'fail'}
        title={notAResult
          ? (outcome === 'couldnt_run' ? 'The test couldn’t run' : 'The test didn’t start')
          : unsure
            ? `${unsureTitle}${item.failed_step ? ` at “${String(item.failed_step)}”` : ''}`
            : `${auto ? `Attempt ${attempt}` : 'Test'} failed${item.failed_step ? ` at “${String(item.failed_step)}”` : ''}`}
        meta={clock || undefined}
        footer={notAResult
          ? <Button variant="brand" size="sm" disabled={busy} onClick={() => run(() => flowTestPrepare(wf))}>Run the test again</Button>
          : undefined}
      >
        <p className="leading-[1.6] text-[var(--text-primary)]">{String(item.summary || 'Something went wrong at this step.')}</p>
        {notAResult && <p className="mt-2 text-xs text-[var(--text-secondary)]">Nothing is wrong with the workflow, and its last test result hasn’t changed.</p>}
        {typeof item.failure_image === 'string' && item.failure_image && (
          <img
            src={item.failure_image}
            alt="The page at the moment the step failed"
            className="mt-3 max-h-56 w-full rounded-[8px] border border-[var(--border-subtle)] object-contain object-top"
          />
        )}
        {changed.length > 0 && (
          // BUILD-100: the test stopped partway, but earlier steps were real. Say which, so the person can check the app.
          <div className="mt-3">
            <p className="text-sm text-[var(--text-primary)]">These steps already ran and sent something to the app. It may or may not have been saved, so check there:</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-[var(--text-secondary)]">
              {changed.map((name, k) => <li key={k}>{name}</li>)}
            </ul>
          </div>
        )}
        <div className="mt-3">{rowList}</div>
        {item.nothing_sent === true && <p className="mt-2 text-xs text-[var(--text-secondary)]">Nothing was saved or sent.</p>}
        {item.error ? <Disclosure label="Technical details">{String(item.error)}</Disclosure> : null}
      </CardShell>
    )
  }

  if (state === 'passed') {
    const approved = item.approved === true
    // Proof of Done: a run can finish without proving every step. Say so plainly; the checks behind it
    // are one click down.
    const outcome = String(item.outcome ?? 'done')
    const notes = (Array.isArray(item.notes) ? item.notes : []) as string[]
    const warnings = (Array.isArray(item.warnings) ? item.warnings : []) as string[]
    const proofSteps = (Array.isArray(item.proof_steps) ? item.proof_steps : []) as ProofStep[]
    const careful = outcome === 'done_please_check' || outcome === 'submitted'
    // Steps the run could not prove: the person looks at each in the app and ticks it before approving.
    const unproven = (Array.isArray(item.unproven_steps) ? item.unproven_steps : []) as string[]
    // A practice demo has nothing real to look at: the box is not asked for.
    const allTicked = touring || unproven.every((u) => ticked.includes(u))
    return (
      <CardShell
        glyph={careful && !approved ? 'warn' : 'ok'}
        title={approved ? 'Approved' : outcome === 'done_please_check' ? 'Test finished — please check' : outcome === 'submitted' ? 'Couldn’t confirm it finished' : 'Test passed'}
        meta={approved ? 'by you' : `${plural(Number(item.steps_ran ?? rows.length), 'step')}${clock ? ` · ${clock}` : ''}`}
        footer={
          <>
            {!approved && !careful && (
              <Button variant="brand" size="sm" data-tour="approve" disabled={busy} onClick={() => run(() => flowApprove(wf, cardId, false, changeWaiting))}>{changeWaiting ? 'Dismiss the proposed change and approve' : 'Approve'}</Button>
            )}
            {!approved && careful && (
              <Button variant="brand" size="sm" data-tour="approve" disabled={busy || !allTicked} onClick={() => run(() => flowApprove(wf, cardId, true, changeWaiting))}>{changeWaiting ? 'It worked — dismiss the change and approve' : touring ? 'Approve' : 'It worked — approve and send to admin'}</Button>
            )}
            <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => flowTestPrepare(wf))}>Test with other inputs</Button>
          </>
        }
      >
        {proofSteps.some((s) => s.saw) && (
          <p className="text-[var(--text-secondary)]">It worked: the app showed “{[...proofSteps].reverse().find((s) => s.saw)?.saw}”.</p>
        )}
        {item.irreversible_ran === true && (
          <p className="flex items-start gap-2 text-status-warn"><StatusGlyph kind="warn" /><span className="text-[var(--text-secondary)]">Because you let the last steps run, this test did the real thing. Remove it in the app if it was test data.</span></p>
        )}
        {outcome === 'submitted' && (
          <p className="text-[var(--text-secondary)]">The app took the work, but nothing on screen showed that it finished. Look at the result in the app. If it’s there, press “It worked — approve and send to admin”; if not, test it again.</p>
        )}
        {!approved && careful && unproven.length > 0 && (
          <div className="mt-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[var(--text-secondary)]">Look at the page and tick each one that really happened:</p>
              <ShowTestPage />
            </div>
            <ul className="mt-1 space-y-1">
              {unproven.map((u) => (
                <li key={u}>
                  <label className="flex items-start gap-2">
                    <input
                      type="checkbox"
                      className="mt-1"
                      checked={ticked.includes(u)}
                      onChange={(e) => setTicked(e.target.checked ? [...ticked, u] : ticked.filter((x) => x !== u))}
                    />
                    <span>{u}</span>
                  </label>
                </li>
              ))}
            </ul>
            {!allTicked && <p className="mt-2 text-xs text-[var(--text-meta)]">Tick each one, then press “It worked — approve and send to admin”.</p>}
          </div>
        )}
        {approved && careful && notes.length > 0 && (
          <p className="mt-1 text-xs text-[var(--text-meta)]">You looked at the result yourself and said it worked, so the “couldn’t confirm” notes no longer apply.</p>
        )}
        {!(approved && careful) && notes.length > 0 && (
          <ul className="mt-1 space-y-1">
            {notes.map((n) => (
              <li key={n} className="flex items-start gap-2"><StatusGlyph kind="warn" /><span className="text-[var(--text-secondary)]">{n}</span></li>
            ))}
          </ul>
        )}
        {warnings.length > 0 && (
          <ul className="mt-1 space-y-1">
            {warnings.map((w) => (
              <li key={w} className="flex items-start gap-2"><StatusGlyph kind="warn" /><span className="text-[var(--text-secondary)]">{w}</span></li>
            ))}
          </ul>
        )}
        {proofSteps.length > 0 && (
          <Disclosure label="What was checked">
            <ul className="space-y-0.5">
              {proofSteps.map((s) => (
                <li key={`${s.index}-${s.intent}`}>{s.intent || `Step ${Number(s.index ?? 0) + 1}`}: {PROOF_WORDS[s.verdict] ?? s.verdict}{s.saw ? ` — saw “${s.saw}”` : ''}</li>
              ))}
            </ul>
          </Disclosure>
        )}
        {(Array.isArray(item.saved_files) ? (item.saved_files as string[]) : []).map((p) => <SavedFile key={p} path={p} />)}
        {typeof item.outputs === 'object' && item.outputs !== null && Object.keys(item.outputs as Record<string, string>).length > 0 && (
          <div className="mt-2">
            <p className="text-xs text-[var(--text-meta)]">What the run read back</p>
            <OutputsView outputs={Object.entries(item.outputs as Record<string, unknown>).map(([name, value]) => ({ name, value }))} />
          </div>
        )}
        {approved && typeof item.build_error === 'string' && item.build_error && <p className="mt-2 text-xs text-status-warn">▲ Approved, but packaging it failed: {item.build_error}</p>}
        {approved && <p className="mt-1 text-xs text-[var(--text-meta)]">{item.practice === true ? 'Approved. This was practice, so nothing was sent to your admin.' : 'Approved. It goes to your admin, who releases it to groups. You can run it from My workflows.'}</p>}
      </CardShell>
    )
  }

  if (state === 'ended_before_irreversible') {
    return (
      <CardShell
        glyph="none"
        title={`Passed up to “${String(item.stopped_before ?? 'the last steps')}”`}
        meta="Not a full pass"
        footer={<Button variant="outline" size="sm" onClick={() => run(() => flowTestPrepare(wf))}>Run again</Button>}
      >
        You ended the test before the steps that can’t be undone{item.declined ? ' (you didn’t confirm)' : ''}. {item.after_confirmed ? 'Only what you allowed was done; nothing more was sent.' : 'Nothing was sent.'} A workflow isn’t tested until it runs to the end.
      </CardShell>
    )
  }

  if (state === 'ended_at_popup') {
    // Not every question is about a popup (test_flow.py::_about_a_popup).
    const popup = !/^(element|pick|step)_/.test(String(item.reason ?? ''))
    return (
      <CardShell
        glyph="none"
        title={popup ? `Ended at the “${String(item.popup ?? 'popup')}” popup` : `Ended at the question “${String(item.popup ?? '')}”`}
        meta="Not a full pass"
        footer={<Button variant="outline" size="sm" onClick={() => run(() => flowTestPrepare(wf))}>Run again</Button>}
      >
        You ended the test at a {popup ? 'popup' : 'question'} you were asked about, after {plural(Number(item.steps_ran ?? rows.length), 'step')}. A workflow isn’t tested until it runs to the end.
      </CardShell>
    )
  }

  if (state === 'interrupted') {
    return (
      <CardShell
        glyph="warn"
        title="This test was interrupted"
        meta="Studio was closed or restarted while it ran"
        footer={<Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => flowTestPrepare(wf))}>Test again</Button>}
      >
        <p>It didn’t finish, and a paused test can’t be picked up again. If a step saved or sent something before this stopped, check the app.</p>
      </CardShell>
    )
  }

  if (state === 'stopped') {
    return (
      <CardShell
        glyph="none"
        title="Test stopped by you"
        footer={<Button variant="outline" size="sm" onClick={() => run(() => flowTestPrepare(wf))}>Run again</Button>}
      >
        <p>{plural(Number(item.steps_ran ?? rows.length), 'step')} ran{item.last_step ? `, up to “${String(item.last_step)}”` : ''}. The rest didn’t. If a step saved something, check the app.</p>
      </CardShell>
    )
  }

  if (state === 'needs_sign_in') {
    return (
      <CardShell
        glyph="warn"
        title="A sign-in expired during the test"
        footer={
          <>
            <Button variant="brand" size="sm" disabled={busy} onClick={() => run(() => flowSignInThenTest(wf))}>Sign in and test again</Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => flowTestPrepare(wf))}>Test again</Button>
          </>
        }
      >
        <p>
          The test paused because a saved sign-in stopped working — nothing in the workflow failed, and no automatic fix was tried.
          Use the same account you recorded with. “Sign in and test again” signs in, then runs the same test with the same inputs.
        </p>
        {item.detail ? <p className="mt-1 text-xs text-[var(--text-meta)]">{String(item.detail)}</p> : null}
      </CardShell>
    )
  }

  if (state === 'previewed') {
    return (
      <CardShell
        glyph="warn"
        title="Preview finished"
        footer={<Button variant="outline" size="sm" onClick={() => run(() => flowTestPrepare(wf))}>Test again</Button>}
      >
        This test engine is older than the safety guard, so I previewed instead: steps that can’t be undone were checked but not run. A preview doesn’t count as a pass — update Conxa to run a full test.
      </CardShell>
    )
  }
  return null
}

/** Finds why a test failed and says so; the proposed fix is its own change card, and only Apply on it changes anything. */
export function AutofixCard({ threadId, item }: CardProps) {
  const wf = workflowIdOf(threadId)
  const { busy, run } = useAction(threadId)
  const openEdit = useOpenEdit(threadId)
  const state = String(item.state)
  const retry = (
    <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => flowInvestigate(wf))}>Try again</Button>
  )
  const editByHand = openEdit && <Button variant="outline" size="sm" title="Opens Human Edit" onClick={openEdit}>Edit the steps myself</Button>

  if (state === 'running') {
    return (
      <CardShell
        glyph="run"
        title="Finding why the test failed"
        meta={item.phase ? String(item.phase) : undefined}
        footer={<Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => flowAutofixStop(wf))}>Stop</Button>}
      >
        Nothing is changed until you say so.
      </CardShell>
    )
  }
  if (state === 'done') {
    return <CardShell glyph="ok" title="Found the cause">The proposed fix is below. Press Apply to make it and test again, or tell me how you’d fix it instead.</CardShell>
  }
  if (state === 'no_fix') {
    return (
      <CardShell glyph="warn" title="No fix I’m sure about" footer={<>{retry}{editByHand}</>}>
        {item.cause ? <p className="mb-1 text-[var(--text-primary)]">{String(item.cause)}</p> : null}
        Tell me in the chat how you’d like it fixed, and I’ll turn that into a change for you to approve.
      </CardShell>
    )
  }
  if (state === 'needs_answer') {
    // The test stopped on purpose at something it was never told how to handle. The cause is already known, so there
    // is no "try again" here: the person tells Conxa in the chat, or fixes it by hand.
    // A stop because the name is already there asks nothing: another value is what is needed (T-UX-45).
    const refused = item.by_hand === false // the app rejected the value: another value is the usual answer
    const taken = /already (exists|taken|in use|belongs)/i.test(String(item.reason ?? ''))
    return (
      <CardShell glyph="warn" title={taken ? 'Stopped: that is already taken' : refused ? 'Stopped: the app rejected that value' : 'This needs your answer'}
        footer={taken || refused ? <><Button variant="brand" size="sm" disabled={busy} onClick={() => run(() => flowTestPrepare(wf))}>Test with another value</Button>{editByHand}</> : editByHand}>
        {item.reason ? String(item.reason) : 'Tell me in the chat how this should be handled.'}
      </CardShell>
    )
  }
  if (state === 'interrupted') {
    return <CardShell glyph="warn" title="Looking for the cause was interrupted" meta="Studio was closed or restarted" footer={retry}>Nothing was changed.</CardShell>
  }
  if (state === 'passed') {
    // Saved before fixes needed your approval: the old loop made changes by itself.
    return <CardShell glyph="ok" title={`Test passed on attempt ${String(item.attempts ?? '')}`}>Approving is still up to you.</CardShell>
  }
  return (
    <CardShell glyph="none" title={state === 'failed' ? 'Couldn’t look into it' : 'Stopped'} footer={<>{retry}{editByHand}</>}>
      {item.reason ? <p className="text-[var(--text-primary)]">{String(item.reason)}</p> : <p>Nothing was changed.</p>}
    </CardShell>
  )
}

/** The test's browser stays open after the run so the result can be checked; this brings it back if it was folded away. */
function ShowTestPage() {
  const open = useBrowserStore((b) => b.run?.kind === 'test')
  const setFolded = useBrowserStore((b) => b.setFolded)
  if (!open) return <span className="text-xs text-[var(--text-meta)]">The test browser has closed. Test again to look at the page.</span>
  return <Button type="button" variant="outline" size="sm" onClick={() => setFolded(false)}>Show me the page</Button>
}
