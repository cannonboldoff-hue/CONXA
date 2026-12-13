import { CheckCircle2, XCircle } from 'lucide-react'
import { runBlock } from '@/api/myWorkflowsApi'
import { RunOutputs } from '@/components/myWorkflows/RunOutputs'
import { SavedFile } from '@/components/myWorkflows/SavedFile'

/** Plain words first; the engine's full reply is behind the summary line. */
export function RunOutcome({ run, label }: { run: { ok: boolean; message: string; reason?: string; picture?: string }; label?: string }) {
  const files = runBlock(run.message, 'Downloaded files')
  const warnings = runBlock(run.message, 'Warning')
  return (
    <div role="status" className="flex gap-2 text-sm">
      {run.ok ? (
        <CheckCircle2 aria-label="Done" className="size-4 shrink-0 text-emerald-400" />
      ) : (
        <XCircle aria-label="Did not finish" className="size-4 shrink-0 text-red-400" />
      )}
      <div className="min-w-0 space-y-1">
        <details>
          <summary className="cursor-pointer text-[#e8e6e3]">{label ?? (run.ok ? 'Done.' : 'This run did not finish.')}</summary>
          <pre className="whitespace-pre-wrap break-words text-xs text-[#8e8e8e]">{run.message.replace(/\n?Recovery ceiling[^\n]*/g, '')}</pre>
        </details>
        {!run.ok && run.reason && <p className="break-words text-[var(--text-secondary)]">{run.reason}</p>}
        <RunOutputs message={run.message} />
        {files.map((f) => (
          <SavedFile key={f} path={f} />
        ))}
        {run.picture && (
          <details>
            <summary className="cursor-pointer text-xs text-[#8e8e8e]">Last picture of the page</summary>
            <img src={run.picture} alt="The page as the run left it" className="mt-1 max-h-64 rounded-md border border-white/10" />
          </details>
        )}
        {warnings.map((w) => (
          <p key={w} className="text-xs text-amber-400">{w}</p>
        ))}
      </div>
    </div>
  )
}
