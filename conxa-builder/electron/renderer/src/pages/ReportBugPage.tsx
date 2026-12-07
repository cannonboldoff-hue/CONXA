import { useState, type ChangeEvent, type FormEvent } from 'react'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useQuery } from '@tanstack/react-query'
import { polishBugReport, reportBug, type BugAttachment } from '@/api/accessApi'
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
  const [description, setDescription] = useState('')
  const contactEmail = identity?.email ?? ''
  const [workflowId, setWorkflowId] = useState('')
  const [polished, setPolished] = useState(false)
  const workflows = normalizeWorkflowList(useQuery({ queryKey: ['workflows'], queryFn: fetchWorkflows }).data)
  const [files, setFiles] = useState<File[]>([])

  const totalBytes = files.reduce((sum, f) => sum + f.size, 0)
  const tooMany = files.length > MAX_ATTACHMENTS
  const tooBig = totalBytes > MAX_TOTAL_BYTES

  const send = useMutation({
    mutationFn: async () =>
      reportBug({
        description,
        contact_email: contactEmail,
        attachments: await Promise.all(files.map(toAttachment)),
        workflow_id: workflowId || undefined,
      }),
    onSuccess: () => {
      toast.success('Report sent. Thanks for the details.')
      setDescription('')
      setFiles([])
      setWorkflowId('')
      setPolished(false)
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
  const blocked = !description.trim() || tooMany || tooBig || busy

  function pick(e: ChangeEvent<HTMLInputElement>) {
    setFiles((prev) => [...prev, ...Array.from(e.target.files ?? [])].slice(0, MAX_ATTACHMENTS + 5))
    e.target.value = ''
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    if (blocked) return
    if (polished) send.mutate()
    else polish.mutate()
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
            rows={16}
            className="min-h-80 resize-y"
            disabled={polish.isPending}
            maxLength={10_000}
            placeholder="What did you do, what happened, what did you expect?"
          />
        </div>

        <div className="space-y-1.5">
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
        </div>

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
            {busy ? <Loader2 className="size-4 animate-spin" /> : !polished && <Sparkles className="size-4" />}
            {polish.isPending ? 'Tidying up…' : polished ? 'Send report' : 'Tidy up with AI'}
          </Button>
        </div>
      </form>
    </div>
  )
}
