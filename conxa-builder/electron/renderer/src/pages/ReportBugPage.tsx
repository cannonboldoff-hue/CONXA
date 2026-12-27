import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react'
import { useLocation } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useQuery } from '@tanstack/react-query'
import { polishBugReport, reportBug, type BugAttachment } from '@/api/accessApi'
import { myRunReport, type ReportedRun } from '@/api/myWorkflowsApi'
import { fetchWorkflows, normalizeWorkflowList } from '@/api/workflowsApi'
import { useAuth } from '@/contexts/AuthContext'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { CmdError } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { Bug, Loader2, Paperclip, Sparkles, X } from 'lucide-react'

const MAX_ATTACHMENTS = 5
const MAX_TOTAL_BYTES = 25 * 1024 * 1024

const formatBytes = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`

function toAttachment(file: File): Promise<BugAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result as string
      resolve({
        filename: file.name,
        content_type: file.type || 'application/octet-stream',
        content_base64: result.slice(result.indexOf(',') + 1),
      })
    }
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file.'))
    reader.readAsDataURL(file)
  })
}

function plainError(err: unknown): string {
  if (err instanceof CmdError && err.code === 'bug_reports_not_configured') return 'Sending reports is not set up yet. Please email the team instead.'
  return err instanceof Error ? err.message : 'Could not send the report.'
}

/** Builder tab: tell the Conxa team about a problem, with files if they help. */
export function ReportBugPage() {
  const { identity } = useAuth()
  // Opened from a run: that run's log comes along, and the person reads it before it goes anywhere.
  const from = useLocation().state as { run?: ReportedRun; workflowId?: string } | null
  const run = from?.run
  const [description, setDescription] = useState(() =>
    !run ? '' : `${run.name} ${run.ok ? 'finished, but the result is not right.' : `didn't finish.${run.reason ? ` ${run.reason}` : ''}`}`)
  const [log, setLog] = useState('')
  const [sent, setSent] = useState(false)
  const report = useQuery({ queryKey: ['run-report', run?.workspace_id, run?.skill, run?.at], queryFn: () => myRunReport(run!), enabled: Boolean(run), retry: false, staleTime: Infinity })
  const built = report.data?.log
  useEffect(() => { if (built) setLog(built) }, [built])
  const contactEmail = identity?.email ?? ''
  const [workflowId, setWorkflowId] = useState(from?.workflowId ?? '')
  const [polished, setPolished] = useState(false)
  const workflows = normalizeWorkflowList(useQuery({ queryKey: ['workflows'], queryFn: fetchWorkflows }).data)
  const [files, setFiles] = useState<File[]>([])

  const logFile = run && log.trim() ? new File([log], 'run-log.txt', { type: 'text/plain' }) : null
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0) + (logFile?.size ?? 0)
  const tooMany = files.length > MAX_ATTACHMENTS
  const tooBig = totalBytes > MAX_TOTAL_BYTES

  const send = useMutation({
    mutationFn: async () =>
      reportBug({
        description,
        contact_email: contactEmail,
        attachments: await Promise.all([...files, ...(logFile ? [logFile] : [])].map(toAttachment)),
        workflow_id: workflowId || undefined,
      }),
    onSuccess: () => {
      toast.success('Report sent. Thanks for the details.')
      setDescription('')
      setFiles([])
      setWorkflowId('')
      setPolished(false)
      setLog('')
      setSent(true)
    },
    onError: (err) => toast.error(plainError(err)),
  })

  // First click tidies the note with AI; the second click sends it.
  const polish = useMutation({
    mutationFn: () => polishBugReport({ description, workflow_id: workflowId || undefined }),
    onSuccess: (r) => {
      setDescription(r.description)
      setPolished(true)
      toast.success('Tidied up. Read it, change anything you like, then click Send report.')
    },
    onError: (err) => {
      setPolished(true)
      toast.error(`${err instanceof Error ? err.message : 'The AI could not tidy your note.'} Your text is unchanged: click Send report to send it as it is.`)
    },
  })

  const busy = send.isPending || polish.isPending
  const blocked = !description.trim() || tooMany || tooBig || busy || (Boolean(run) && report.isPending)

  function pick(e: ChangeEvent<HTMLInputElement>) {
    setFiles((prev) => [...prev, ...Array.from(e.target.files ?? [])].slice(0, MAX_ATTACHMENTS + 5))
    e.target.value = ''
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (blocked) return
    if (polished || run) send.mutate()   // a run report never goes to the AI first
    else polish.mutate()
  }

  if (run && sent) {
    return (
      <div className="h-full overflow-y-auto">
        <PageHeader title="Report sent" description="The Conxa team has it. You can go back to your work." />
      </div>
    )
  }

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title="Report a bug" description="Send details straight to the team." />
      <form className="mx-auto w-full max-w-5xl space-y-4 px-4 py-4 sm:px-6" onSubmit={submit}>
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <Bug className="size-4 text-[var(--text-meta)]" />
          What happened
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="bug-description">Describe the problem</Label>
          <Textarea
            id="bug-description"
            value={description}
            onChange={(e) => {
              setDescription(e.target.value)
              setPolished(false)
            }}
            required
            rows={run ? 4 : 16}
            className={cn('resize-y', !run && 'min-h-80')}
            disabled={polish.isPending}
            maxLength={10_000}
            placeholder="What did you do, what happened, what did you expect?"
          />
        </div>

        {run && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="bug-log">What happened in this run</Label>
              {log && <Button type="button" variant="ghost" size="sm" onClick={() => setLog('')}>Remove this log</Button>}
            </div>
            <p className="text-xs text-[var(--text-meta)]">
              This goes to the Conxa team when you press Send report, and not before. Check it for customer names or numbers. You can change or remove anything.
            </p>
            {report.isPending ? <p role="status" className="text-xs text-[var(--text-meta)]">Getting the log…</p>
              : report.isError ? <p role="alert" className="text-xs text-status-warn">The log could not be read. You can still send your note.</p>
              : <Textarea id="bug-log" value={log} onChange={(e) => setLog(e.target.value)} rows={12} spellCheck={false} className="max-h-96 resize-y font-mono text-xs" />}
          </div>
        )}

        {!run && <div className="space-y-1.5">
          <Label htmlFor="bug-workflow">Which workflow is this about? (optional)</Label>
          <select
            id="bug-workflow"
            value={workflowId}
            onChange={(e) => setWorkflowId(e.target.value)}
            className="h-9 w-full rounded-lg border border-white/10 bg-transparent px-2.5 text-sm text-[var(--text-primary)]"
          >
            <option value="" className="bg-neutral-900">None</option>
            {workflows.map((wf) => (
              <option key={wf.id} value={wf.id} className="bg-neutral-900">{wf.name}</option>
            ))}
          </select>
          {workflowId && (
            <p className="text-xs text-[var(--text-meta)]">
              The whole workflow goes to the Conxa team with this report: its recording, steps, chats and answers. Saved sign-ins never do.
            </p>
          )}
        </div>}

        <div className="space-y-1.5">
          <Label htmlFor="bug-attachments">Attachments (screenshots, screen recording)</Label>
          <label
            htmlFor="bug-attachments"
            className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-white/15 px-3 py-2.5 text-sm text-[var(--text-meta)] transition-colors hover:border-white/25 hover:text-[var(--text-primary)]"
          >
            <Paperclip className="size-4 shrink-0" />
            Choose files
          </label>
          <input
            id="bug-attachments"
            type="file"
            multiple
            accept="image/*,video/*,.log,.txt,.har,.json,.pdf,.zip"
            onChange={pick}
            className="sr-only"
          />
          {files.length > 0 && (
            <ul className="mt-2 space-y-1.5">
              {files.map((file, i) => (
                <li
                  key={`${file.name}-${i}`}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/8 bg-white/[0.02] px-2.5 py-1.5 text-xs"
                >
                  <span className="min-w-0 truncate">{file.name}</span>
                  <span className="shrink-0 text-[var(--text-meta)]">{formatBytes(file.size)}</span>
                  <button
                    type="button"
                    onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}
                    aria-label={`Remove ${file.name}`}
                    className="shrink-0 rounded p-0.5 text-[var(--text-meta)] hover:text-[var(--text-primary)]"
                  >
                    <X className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <p className={cn('text-xs', tooMany || tooBig ? 'text-red-300' : 'text-[var(--text-meta)]')}>
            {formatBytes(totalBytes)} of {formatBytes(MAX_TOTAL_BYTES)} · {files.length} of {MAX_ATTACHMENTS} files
            {tooMany ? ' — remove some files.' : tooBig ? ' — total is too large.' : ''}
          </p>
        </div>

        <div className="flex justify-end border-t border-white/6 pt-3">
          <Button type="submit" disabled={blocked}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : !polished && !run && <Sparkles className="size-4" />}
            {polish.isPending ? 'Tidying up…' : polished || run ? 'Send report' : 'Tidy up with AI'}
          </Button>
        </div>
      </form>
    </div>
  )
}
