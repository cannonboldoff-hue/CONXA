import { useState } from 'react'
import { runBlock } from '@/api/myWorkflowsApi'
import { StatusGlyph } from '@/components/shell/StatusGlyph'
import { RunOutputs } from '@/components/myWorkflows/RunOutputs'
import { ReportProblemButton, reportOf } from '@/components/myWorkflows/ReportProblemButton'
import { SavedFile } from '@/components/myWorkflows/SavedFile'
import { RunQuestion, SENT_NOTE } from '@/components/myWorkflows/RunQuestion'
import { Button } from '@/components/ui/button'
import type { StatusKind } from '@/lib/status'
import { useRunStore } from '@/store/runStore'

const GLYPH: Record<string, StatusKind> = { running: 'run', done: 'ok', failed: 'fail', needs_you: 'warn' }
const LINE_LABEL: Record<string, string> = { running: 'In progress', done: 'Done', failed: 'Failed', needs_you: 'Needs you' }

/** What a run is doing, in plain words, as it happens; the answer, the result and Done live here too.
 * The one accent button, Done, appears only when the run has ended: nothing closes the browser by itself. */
export function RunLog({ onDone, onRunAgain, progress }: {
  onDone: () => void
  onRunAgain: () => void
  /** A list run: "Row 7 of 50 · …". */
  progress?: string
}) {
  const run = useRunStore((s) => s.active)
  const answer = useRunStore((s) => s.answer)
  const stop = useRunStore((s) => s.stop)
  const abandon = useRunStore((s) => s.abandon)
  const [details, setDetails] = useState(false)
  if (!run) return null

  const finished = run.status === 'finished'
  const result = run.result
  const ask = result?.ask
  const files = result ? runBlock(result.message, 'Downloaded files') : []
  const warnings = result ? runBlock(result.message, 'Warning') : []
  const heading = !finished
    ? { glyph: 'run' as const, text: `Running ${run.workflow.name}` }
    : ask
      ? { glyph: 'warn' as const, text: `${run.workflow.name} needs you` }
      : result?.ok
        ? { glyph: 'ok' as const, text: 'Finished' }
        : { glyph: 'fail' as const, text: "Didn't finish" }

  return (
    <section aria-label="Run" className="space-y-4">
      <div>
        <h2 className="flex items-center gap-2 text-base font-medium text-[var(--text-primary)]">
          <StatusGlyph kind={heading.glyph} label={heading.text} /> {heading.text}
        </h2>
        {progress && <p className="mt-1 text-sm text-[var(--text-secondary)]">{progress}</p>}
      </div>

      <ol role="log" aria-live="polite" aria-label="Steps" className="space-y-1.5">
        {run.lines.map((l) => (
          <li key={l.key} className="flex items-center gap-2 text-sm text-[var(--text-secondary)]">
            <StatusGlyph kind={GLYPH[l.state] ?? 'none'} label={LINE_LABEL[l.state]} />
            <span>{l.text}</span>
          </li>
        ))}
        {!run.lines.length && !finished && <li className="text-sm text-[var(--text-meta)]">Getting started…</li>}
      </ol>

      {ask && (
        <RunQuestion
          ask={ask}
          disabled={false}
          onChoose={(choice, fills, often) => void answer({ step_index: ask.step_index, choice, fills, often })}
          onStop={abandon}
        />
      )}

      {finished && result && !ask && (
        <div className="space-y-1">
          <p role="status" className="text-sm text-[var(--text-primary)]">
            {result.ok ? 'This run finished.' : `This run did not finish.${result.reason ? ` ${result.reason}` : ''}`}
          </p>
          {result && <RunOutputs message={result.message} />}
          {files.map((f) => <SavedFile key={f} path={f} />)}
          {warnings.map((w) => <p key={w} className="text-xs text-status-warn">▲ {w}</p>)}
          {run.popupSent && <p role="status" className="text-xs text-[var(--text-secondary)]">{SENT_NOTE}</p>}
        </div>
      )}

      {(finished || run.details.length > 0) && (
        <div>
          <button
            type="button"
            aria-expanded={details}
            onClick={() => setDetails((v) => !v)}
            className="text-xs text-[var(--text-meta)] underline underline-offset-2 hover:text-[var(--text-primary)]"
          >
            Details
          </button>
          {details && (
            <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words text-xs text-[var(--text-meta)]">
              {[result?.message, ...run.details.map((d) => `${d.phase}  ${d.ms} ms`)].filter(Boolean).join('\n')}
            </pre>
          )}
        </div>
      )}

      <div className="flex gap-2">
        {!finished && (
          <Button variant="outline" size="sm" disabled={run.stopState === 'stopping'} onClick={() => void stop()}>
            {run.stopState === 'stopping' ? 'Stopping…' : 'Stop this run'}
          </Button>
        )}
        {run.stopState === 'failed' && !finished && (
          <p role="status" className="self-center text-xs text-status-warn">Stop did not reach the run yet. Press Stop again in a moment.</p>
        )}
        {finished && !ask && (
          <>
            <Button variant="brand" onClick={onDone}>Done</Button>
            <Button variant="outline" onClick={onRunAgain}>Run again</Button>
            <ReportProblemButton run={reportOf(run)} />
          </>
        )}
      </div>
    </section>
  )
}
