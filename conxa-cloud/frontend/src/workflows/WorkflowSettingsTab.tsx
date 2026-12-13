'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { fetchAuditEvents } from '@/api/productApi'
import { archiveSkill, unarchiveSkill, fetchSkillPackVersions } from '@/api/workflowsApi'
import type { WorkflowRow } from '@/api/adminApi'
import { ConfirmSheet } from '@/components/admin/ConfirmSheet'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { errorMessage } from '@/lib/apiBase'
import { queryKeys } from '@/lib/queryKeys'
import { whenWord } from '@/workflows/words'

export function WorkflowSettingsTab({ row }: { row: WorkflowRow }) {
  const qc = useQueryClient()
  const [open, setOpen] = useState(false)
  const versions = useQuery({ queryKey: queryKeys.skillPackVersions(row.skill_slug), queryFn: () => fetchSkillPackVersions(row.skill_slug), retry: false })
  const audit = useQuery({ queryKey: queryKeys.auditEvents(`wf-${row.skill_slug}`), queryFn: () => fetchAuditEvents(50, { workflow: row.skill_slug }), retry: false })
  const go = useMutation({
    mutationFn: () => (row.archived ? unarchiveSkill(row.skill_slug) : archiveSkill(row.skill_slug)),
    onSuccess: () => { setOpen(false); qc.invalidateQueries({ queryKey: ['workflows-summary'] }); qc.invalidateQueries({ queryKey: ['groups-summary'] }) },
  })
  const live = versions.data?.current_stable
  return (
    <div className="space-y-8">
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-zinc-100">{row.archived ? 'Restore' : 'Archive'}</h2>
        <p className="text-sm text-zinc-300">Archiving takes it off every computer at the next sync. Its history stays, and Restore brings it back.</p>
        <Button variant="outline" className={`min-h-11 sm:min-h-8 ${row.archived ? '' : 'border-red-500/30 text-red-300'}`} onClick={() => setOpen(true)}>{row.archived ? 'Restore…' : 'Archive…'}</Button>
      </section>
      <details className="text-sm text-zinc-300">
        <summary className="min-h-11 cursor-pointer py-2 md:min-h-0">Details</summary>
        <dl className="mt-3 space-y-2">
          <div>Workflow ID: <span className="select-all font-mono text-xs text-zinc-100">{row.skill_slug}</span></div>
          <div>Release notes of the live version: {live?.release_notes || '—'}</div>
          <div>Computers with this version: {row.computers_on_version ?? 0} of {row.computers}</div>
        </dl>
        <h3 className="mt-4 text-xs font-semibold text-zinc-200">Audit lines for this workflow</h3>
        {audit.isPending ? <Skeleton className="mt-2 h-16" /> : audit.isError ? (
          <p role="alert" className="mt-2 text-xs text-zinc-400">We could not load the audit lines. {errorMessage(audit.error)}</p>
        ) : audit.data.audit_events.length === 0 ? <p className="mt-2 text-xs text-zinc-400">Nothing recorded yet.</p> : (
          <ul className="mt-2 space-y-1 text-xs">
            {audit.data.audit_events.map((e) => (
              <li key={e.id}>{whenWord(e.created_at)} · {e.actor ?? e.user_id} · {e.action.replace(/[._]/g, ' ')}</li>
            ))}
          </ul>
        )}
      </details>
      <ConfirmSheet
        open={open}
        onOpenChange={setOpen}
        title={row.archived ? 'Restore this workflow?' : 'Archive this workflow?'}
        sentence={row.archived ? `Restore ${row.name}? It goes back to its group’s computers at the next sync. Nothing was deleted while it was archived.` : `Archive ${row.name}? It leaves ${row.computers} computer${row.computers === 1 ? '' : 's'} at the next sync. Its history stays and you can restore it any time.`}
        confirmLabel={row.archived ? 'Restore' : 'Archive'}
        destructive={!row.archived}
        pending={go.isPending}
        error={go.error ? errorMessage(go.error) : null}
        onConfirm={() => go.mutate()}
      />
    </div>
  )
}
