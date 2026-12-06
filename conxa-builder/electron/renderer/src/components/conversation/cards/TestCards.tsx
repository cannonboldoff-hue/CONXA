import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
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
} from '@/api/conversationApi'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { CardShell, Disclosure } from '@/components/conversation/parts'
import { StatusGlyph } from '@/components/shell/StatusGlyph'
import { useOpenEdit } from '@/components/conversation/cards/CompileClarifyCards'
import type { CardProps } from '@/components/conversation/cards/ChangeAndDraftCards'
import type { StatusKind } from '@/lib/status'
import { cn } from '@/lib/utils'
import { tourActive, useTourStore } from '@/store/tourStore'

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
  const [guard, setGuard] = useState(item.guard !== false)
  const showBrowser = item.show_browser !== false
  const aiSteps = Number(item.agent_step_count ?? 0)
  // Dry Run ON = AI helper off. A workflow with AI steps can't be dry-run, so it starts (and stays) off.
  const [dryRun, setDryRun] = useState(!(item.use_ai === true || aiSteps > 0))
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
  const irreversible = (Array.isArray(item.irreversible) ? item.irreversible : []) as string[]
  const count = Number(item.irreversible_count ?? irreversible.length)
  const goAhead = (Array.isArray(item.go_ahead) ? item.go_ahead : []) as string[]
  const missing = specs.filter((s) => s.required && !(values[s.id] ?? '').trim())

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
      meta={`from this workflow’s ${plural(specs.length, 'input')} · version ${String(item.version ?? '')}`}
      footer={
        <>
          <Button
            variant="brand"
            size="sm"
            data-tour="test-run"
            disabled={busy}
            onClick={() => (missing.length ? setTried(true) : run(() => flowTestRun(wf, String(item.card_id), values, guard, showBrowser, !dryRun)))}
          >
            Run test
          </Button>
          <span className="text-xs text-[var(--text-meta)]">Builds a fresh test copy first (a few seconds). Tests don’t publish anything.</span>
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

        <label className="flex cursor-pointer items-start gap-2.5 text-sm">
          <input type="checkbox" role="switch" className="mt-1 accent-white" checked={dryRun} disabled={aiSteps > 0} onChange={(e) => setDryRun(e.target.checked)} />
          <span>
            <span className="text-[var(--text-primary)]">Keep the AI helper off</span>
            <span className="block text-xs text-[var(--text-meta)]">
              {dryRun
                ? 'No AI credits are used. The test stops if it reaches a step that needs AI, or an unexpected popup. This does not hold back steps that can’t be undone: those are checked separately before each one runs.'
                : aiSteps > 0
                  ? `The AI helper has to stay on: this workflow has ${plural(aiSteps, 'part')} the AI agent does on its own. Uses AI credits.`
                  : 'The AI helper is on. It can answer an unexpected popup, and uses AI credits only if one appears.'}
            </span>
          </span>
        </label>

        {count > 0 && (
          <div className="rounded-[8px] border border-[var(--border-default)] p-3">
            <p className="flex items-start gap-2 text-sm text-[var(--text-primary)]">
              <StatusGlyph kind="warn" />
              <span>
                This is a real run. {count === 1 ? 'The last step' : `The last ${count} steps`}
                {irreversible.length ? <> — {irreversible.map((n) => `“${n}”`).join(', ')} —</> : null} can’t be undone.
              </span>
            </p>
            {goAhead.length > 0 && (
              <p className="mt-2 text-xs text-[var(--text-meta)]">
                You said to go ahead without asking on {goAhead.map((n) => `“${n}”`).join(', ')}, so the test won’t stop there.
              </p>
            )}
            <label className="mt-2 flex cursor-pointer items-start gap-2.5 text-sm">
              <input type="checkbox" className="mt-1 accent-white" checked={guard} onChange={(e) => setGuard(e.target.checked)} />
              <span>
                <span className="text-[var(--text-primary)]">Ask before steps that can’t be undone</span>
                <span className="block text-xs text-[var(--text-meta)]">
                  {guard ? 'The test pauses before them so nothing real is sent without your OK.' : 'Runs straight through and does the real thing. Use data you control.'}
                </span>
              </span>
            </label>
          </div>
        )}
      </div>
    </CardShell>
  )
}

type Row = { index: number; name: string; status: 'running' | 'done' | 'failed'; destructive?: boolean; nested?: boolean }
// What the runtime proved for each step (Proof of Done), in everyday words. Unknown verdicts show as sent.
type ProofStep = { index?: number; intent: string; verdict: string; rung?: string | null }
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
  const wf = workflowIdOf(threadId)
  const { busy, run } = useAction(threadId)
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
    return (
      <CardShell
        glyph="run"
        title={auto ? `Re-testing · attempt ${attempt}` : 'Test running'}
        meta={`${total ? `Step ${rows.length} of ${total}` : `${plural(rows.length, 'step')} so far`}${item.guard ? ' · pausing before steps that can’t be undone' : ''}`}
        footer={<Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => flowTestStop(wf))}>Stop test</Button>}
      >
        {rowList}
        <p className="mt-3 text-xs text-[var(--text-meta)]">Clicking in the page while it runs can throw the test off.</p>
      </CardShell>
    )
  }

  if (state === 'waiting_guard' || state === 'waiting_confirm') {
    const confirm = state === 'waiting_confirm'
    return (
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
        <div className="mt-3">{rowList}</div>
      </CardShell>
    )
  }

  if (state === 'waiting_fork') {
    // A popup the workflow can't decide for itself (an unreviewed Replace/Delete, "ask me", or one it
    // was never taught). Only a person answers this; the choices are exactly what the page offered.
    const fork = (item.fork ?? {}) as { title?: string; message?: string; suggested?: string | null; native?: boolean; choices?: { id: string; label: string; role?: string }[] }
    const choices = (fork.choices ?? []).filter((c) => c.id !== '__stop__')
    // The page's own OK/Cancel box has no title of its own ("confirm"): say what it is, and show its words below.
    return (
      <CardShell
        glyph="warn"
        title={fork.native ? 'The page is asking you: OK or Cancel?' : `A popup needs your decision${fork.title ? `: “${fork.title}”` : ''}`}
        meta={`${plural(rows.filter((r) => r.status === 'done').length, 'step')} passed`}
        footer={
          <>
            {choices.map((c) => (
              <Button
                key={c.id}
                variant={c.role === 'consequential' ? 'outline' : 'brand'}
                size="sm"
                disabled={busy}
                onClick={() => run(() => flowTestDecision(wf, `fork:${c.id}`))}
              >
                {c.label}{c.id === fork.suggested ? ' (what you chose when recording)' : ''}
              </Button>
            ))}
            <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => flowTestDecision(wf, 'end_here'))}>End the test here</Button>
          </>
        }
      >
        {fork.message ? <p>{fork.native ? `“${fork.message}”` : fork.message}</p> : null}
        <p className="mt-2 text-xs text-[var(--text-secondary)]">
          {fork.native
            ? 'The test is paused while the page waits. Conxa never answers this for you: your choice is pressed on the page.'
            : 'The test is paused on the page. Nothing has been changed yet.'}
        </p>
        <div className="mt-3">{rowList}</div>
      </CardShell>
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
            <p className="text-sm text-[var(--text-primary)]">These steps already ran and may have changed something in the app. Check them there:</p>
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
        meta={approved ? `by you${item.approved_version ? ` · version ${String(item.approved_version)}` : ''}` : `${plural(Number(item.steps_ran ?? rows.length), 'step')}${clock ? ` · ${clock}` : ''}`}
        footer={
          <>
            {!approved && !careful && (
              <Button variant="brand" size="sm" data-tour="approve" disabled={busy} onClick={() => run(() => flowApprove(wf, cardId))}>Approve for packaging</Button>
            )}
            {!approved && careful && (
              <Button variant="brand" size="sm" data-tour="approve" disabled={busy || !allTicked} onClick={() => run(() => flowApprove(wf, cardId, true))}>I checked — it worked</Button>
            )}
            <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => flowTestPrepare(wf))}>Test with other inputs</Button>
          </>
        }
      >
        {item.irreversible_ran === true && (
          <p className="flex items-start gap-2 text-status-warn"><StatusGlyph kind="warn" /><span className="text-[var(--text-secondary)]">Because you let the last steps run, this test did the real thing. Remove it in the app if it was test data.</span></p>
        )}
        {outcome === 'submitted' && (
          <p className="text-[var(--text-secondary)]">The app took the work, but nothing on screen showed that it finished. Look at the result in the app. If it’s there, press “I checked — it worked”; if not, test it again.</p>
        )}
        {!approved && outcome === 'done_please_check' && unproven.length > 0 && (
          <div className="mt-2">
            <p className="text-[var(--text-secondary)]">Look at the app and tick each one that really happened:</p>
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
          </div>
        )}
        {notes.length > 0 && (
          <ul className="mt-1 space-y-1">
            {notes.map((n) => (
              <li key={n} className="flex items-start gap-2"><StatusGlyph kind="warn" /><span className="text-[var(--text-secondary)]">{n}</span></li>
            ))}
          </ul>
        )}
        {proofSteps.length > 0 && (
          <Disclosure label="What was checked">
            <ul className="space-y-0.5">
              {proofSteps.map((s) => (
                <li key={`${s.index}-${s.intent}`}>{s.intent || `Step ${Number(s.index ?? 0) + 1}`}: {PROOF_WORDS[s.verdict] ?? s.verdict}</li>
              ))}
            </ul>
          </Disclosure>
        )}
        {typeof item.outputs === 'object' && item.outputs !== null && Object.keys(item.outputs as Record<string, string>).length > 0 && (
          <div className="mt-2">
            <p className="text-xs text-[var(--text-meta)]">What the run read back</p>
            <ul className="mt-1 space-y-0.5">
              {Object.entries(item.outputs as Record<string, string>).map(([k, v]) => (
                <li key={k} className="text-[var(--text-secondary)]"><span className="text-[var(--text-primary)]">{k}</span>: {typeof v === 'object' ? JSON.stringify(v) : String(v)}</li>
              ))}
            </ul>
          </div>
        )}
        {approved && typeof item.build_error === 'string' && item.build_error && <p className="mt-2 text-xs text-status-warn">▲ Approved, but packaging it failed: {item.build_error}</p>}
        {approved && <p className="mt-1 text-xs text-[var(--text-meta)]">Approved. It goes to your admin, who releases it to groups. You can run it from My workflows.</p>}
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
    return (
      <CardShell
        glyph="none"
        title={`Ended at the “${String(item.popup ?? 'popup')}” popup`}
        meta="Not a full pass"
        footer={<Button variant="outline" size="sm" onClick={() => run(() => flowTestPrepare(wf))}>Run again</Button>}
      >
        You ended the test at a popup you were asked about, after {plural(Number(item.steps_ran ?? rows.length), 'step')}. A workflow isn’t tested until it runs to the end.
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
          “Sign in and test again” signs in, then runs the same test with the same inputs.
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
  const editByHand = openEdit && <Button variant="outline" size="sm" onClick={openEdit}>Fix it myself in Human Edit</Button>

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
        Tell me in the chat how you’d like it fixed, and I’ll turn that into a change for you to approve.
      </CardShell>
    )
  }
  if (state === 'needs_answer') {
    // The test stopped on purpose at something it was never told how to handle. The cause is already known, so there
    // is no "try again" here: the person tells Conxa in the chat, or fixes it by hand.
    return (
      <CardShell glyph="warn" title="This needs your answer" footer={editByHand}>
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
