import { useEffect, useState } from 'react'
import { CheckCircle2, Loader2, Rocket } from 'lucide-react'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { getDemo } from '@/lib/tourScripts'
import { useTourStore } from '@/store/tourStore'

/**
 * The Publish page as a demo shows it. It looks and reads like the real one (a version, a note, a Send for approval button) but
 * it is not connected to anything: pressing Publish only waits a moment, then the tour goes on. Nothing is sent
 * anywhere and nothing is released.
 */
export function PracticePublishPage() {
  const demo = getDemo(useTourStore((s) => s.demo))
  const [version, setVersion] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const valid = /^\d+\.\d+\.\d+$/.test(version.trim())
  useEffect(() => {
    if (!busy) return
    const t = window.setTimeout(() => setBusy(false), 1500)
    return () => window.clearTimeout(t)
  }, [busy])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader title="Publish Skill Package" description="Practice only: nothing here is sent anywhere." />
      <div className="mx-auto w-full max-w-[640px] space-y-5 px-6 py-6">
        <div className="flex items-center gap-2.5 rounded-lg border border-[var(--border-default)] px-4 py-3">
          <CheckCircle2 className="size-4 shrink-0 text-emerald-400" />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-[var(--text-primary)]">{demo?.workflowName ?? 'Your workflow'}</p>
            <p className="text-xs text-[var(--text-secondary)]">Approved, ready to publish</p>
          </div>
        </div>
        <label className="block space-y-1.5">
          <span className="text-sm text-[var(--text-primary)]">Version</span>
          <Input data-tour="practice-version" value={version} placeholder="1.0.0" disabled={busy} onChange={(e) => setVersion(e.target.value)} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm text-[var(--text-primary)]">What changed (optional)</span>
          <Textarea data-tour="practice-notes" value={notes} rows={3} placeholder="First release" disabled={busy} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <Button variant="brand" data-tour="practice-publish" disabled={!valid || busy} onClick={() => setBusy(true)}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Rocket className="size-4" />}
          {busy ? 'Sending…' : 'Send for approval'}
        </Button>
      </div>
    </div>
  )
}
