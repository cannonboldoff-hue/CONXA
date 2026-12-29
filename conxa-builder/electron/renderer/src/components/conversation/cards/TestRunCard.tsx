import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { flowApprove, flowTestDecision, flowSignInThenTest, flowTestPrepare, flowTestStop, getLifecycle } from '@/api/conversationApi'
import { Button } from '@/components/ui/button'
import { CardShell, Docked, Disclosure } from '@/components/conversation/parts'
import { StatusGlyph } from '@/components/shell/StatusGlyph'
import type { CardProps } from '@/components/conversation/cards/ChangeAndDraftCards'
import type { StatusKind } from '@/lib/status'
import { cn } from '@/lib/utils'
import { tourActive, useTourStore } from '@/store/tourStore'
import { useBrowserStore } from '@/store/browserStore'
import { SavedFile } from '@/components/myWorkflows/SavedFile'
import { OutputsView } from '@/components/myWorkflows/RunOutputs'
import type { Often } from '@/api/myWorkflowsApi'
import { OftenPicker, PopupFields } from '@/components/myWorkflows/RunQuestion'
import type { PopupField } from '@/api/myWorkflowsApi'
import { workflowIdOf, useAction, plural } from './testCardShared'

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

/** The test's browser stays open after the run so the result can be checked; this brings it back if it was folded away. */
function ShowTestPage() {
  const open = useBrowserStore((b) => b.run?.kind === 'test')
  const setFolded = useBrowserStore((b) => b.setFolded)
  if (!open) return <span className="text-xs text-[var(--text-meta)]">The test browser has closed. Test again to look at the page.</span>
  return <Button type="button" variant="outline" size="sm" onClick={() => setFolded(false)}>Show me the page</Button>
}
