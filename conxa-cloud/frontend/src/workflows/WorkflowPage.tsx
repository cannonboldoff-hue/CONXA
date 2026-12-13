'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { fetchGroupsSummary } from '@/api/adminApi'
import { archiveSkill, fetchSkillPackVersions, rollbackRelease, unarchiveSkill } from '@/api/workflowsApi'
import { ConfirmSheet } from '@/components/admin/ConfirmSheet'
import { ErrorBlock } from '@/components/admin/ErrorBlock'
import { ReleaseSheet } from '@/components/admin/ReleaseSheet'
import { StatusWord } from '@/components/admin/StatusWord'
import { Breadcrumb } from '@/components/layout/Breadcrumb'
import { PageHeader } from '@/components/layout/PageHeader'
import { TabBar, useActiveTab } from '@/components/layout/TabBar'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { RangePicker } from '@/dashboard/DashboardShell'
import { useRange } from '@/dashboard/useRange'
import { ago } from '@/lib/ago'
import { errorMessage } from '@/lib/apiBase'
import { queryKeys } from '@/lib/queryKeys'
import { OverviewTab } from '@/workflows/OverviewTab'
import { RunsTab } from '@/workflows/RunsTab'
import { StepsTab } from '@/workflows/StepsTab'
import { useWorkflowRow } from '@/workflows/useWorkflowRow'
import { VersionsTab } from '@/workflows/VersionsTab'
import { WorkflowSettingsTab } from '@/workflows/WorkflowSettingsTab'

const IDS = ['overview', 'runs', 'steps', 'versions', 'settings']

export function WorkflowPage({ groupParam, skillSlug }: { groupParam: string; skillSlug: string }) {
  const qc = useQueryClient()
  const [range] = useRange()
  const { row, isPending, isError, error, notFound, refetch } = useWorkflowRow(groupParam, skillSlug, range)
  const tab = useActiveTab(IDS)
  const groups = useQuery({ queryKey: ['groups-summary', range], queryFn: () => fetchGroupsSummary(range), retry: false })
  const groupName = groups.data?.groups.find((g) => g.group_id === row?.group_id)?.name ?? 'this group'
  const versions = useQuery({ queryKey: queryKeys.skillPackVersions(skillSlug), queryFn: () => fetchSkillPackVersions(skillSlug), enabled: !!row, retry: false })
  const [releasing, setReleasing] = useState(false)
  const [rolling, setRolling] = useState(false)
  const [archiving, setArchiving] = useState(false)

  const live = versions.data?.current_stable ?? null
  const previous = [...(versions.data?.versions ?? [])]
    .filter((v) => v.status !== 'ready' && live && v.version !== live.version && v.published_at < live.published_at)
    .sort((a, b) => b.published_at - a.published_at)[0]
  const rollback = useMutation({
    mutationFn: () => rollbackRelease(skillSlug, previous!.version),
    onSuccess: () => { setRolling(false); qc.invalidateQueries({ queryKey: ['workflows-summary'] }); qc.invalidateQueries({ queryKey: queryKeys.skillPackVersions(skillSlug) }) },
  })

  if (isPending) return <div className="h-full p-6"><Skeleton className="h-8 w-64" /><Skeleton className="mt-6 h-40" /></div>
  if (isError) return <div className="p-6"><ErrorBlock title="We could not load this workflow." error={error} onRetry={() => refetch()} /></div>
  if (notFound || !row) {
    return (
      <div className="space-y-2 p-6">
        <p className="text-sm text-zinc-300">We could not find this workflow. It may have been archived or moved.</p>
        <Link href="/workflows" className="text-sm underline underline-offset-2">Back to Workflows</Link>
      </div>
    )
  }

  const groupHref = `/workflows/${encodeURIComponent(row.group_id)}`
  return (
    <div className="h-full overflow-y-auto">
      <PageHeader
        breadcrumb={<Breadcrumb items={[{ label: 'Workflows', href: '/workflows' }, { label: groupName, href: groupHref }, { label: row.name }]} />}
        title={row.name}
        description={row.current_version ? `v${row.current_version}` : undefined}
        actions={
          <>
            <StatusWord word={row.word} className="hidden sm:inline-flex" />
            {row.waiting_release ? (
              <Button className="min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8" onClick={() => setReleasing(true)}>Release…</Button>
            ) : row.fix_waiting ? (
              <Button className="min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8" asChild><Link href={`?tab=versions&fix=${encodeURIComponent(row.fix_waiting)}`}>Review fix</Link></Button>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="size-11 md:size-8" aria-label="More actions"><MoreHorizontal aria-hidden /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem disabled={!previous} onSelect={() => setRolling(true)}>Roll back…</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setArchiving(true)}>{row.archived ? 'Restore' : 'Archive…'}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => { void navigator.clipboard?.writeText(row.skill_slug); toast('Copied.') }}>Copy workflow ID</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      />
      <div className="mx-auto w-full max-w-4xl px-4 pt-4 sm:px-6">
        <p className="mb-3 text-sm text-zinc-400">
          {row.waiting_release ? (
            <>Not released yet. It goes to <Link href={groupHref} className="text-zinc-200 underline underline-offset-2">{groupName}</Link> when you release it.</>
          ) : !row.current_version ? (
            // Nothing is live (the only version was sent back): never "Released to …" (T-BUG-32).
            <>Not released. Nobody runs it. The author can send a new version from Conxa.</>
          ) : (
            <>Released to <Link href={groupHref} className="text-zinc-200 underline underline-offset-2">{groupName}</Link> ({row.people} {row.people === 1 ? 'person' : 'people'}) · last run {row.last_run_at ? ago(row.last_run_at) : 'never'} · {row.computers_on_version ?? 0} of {row.computers} {row.computers === 1 ? 'computer has' : 'computers have'} this version</>
          )}
        </p>
        <div className="flex items-end justify-between gap-4">
          <TabBar className="flex-1 border-b-0" tabs={[{ id: 'overview', label: 'Overview' }, { id: 'runs', label: 'Runs' }, { id: 'steps', label: 'Steps' }, { id: 'versions', label: 'Versions & fixes' }, { id: 'settings', label: 'Settings' }]} />
          <RangePicker />
        </div>
        <div className="border-b border-white/8" />
      </div>
      <main className="mx-auto w-full max-w-4xl px-4 py-8 sm:px-6">
        {tab === 'overview' && <OverviewTab row={row} range={range} />}
        {tab === 'runs' && <RunsTab row={row} range={range} />}
        {tab === 'steps' && <StepsTab row={row} range={range} />}
        {tab === 'versions' && <VersionsTab row={row} groupName={groupName} />}
        {tab === 'settings' && <WorkflowSettingsTab row={row} />}
      </main>

      {row.waiting_release && <ReleaseSheet open={releasing} onOpenChange={setReleasing} skillSlug={row.skill_slug} workflowName={row.name} version={row.waiting_release} groupName={groupName} people={row.people} />}
      <ConfirmSheet
        open={rolling}
        onOpenChange={setRolling}
        title="Roll back?"
        sentence={previous ? `Roll ${row.name} back to v${previous.version}? Its ${row.computers} computers go back to v${previous.version} at their next sync.` : ''}
        confirmLabel="Roll back"
        pending={rollback.isPending}
        error={rollback.error ? errorMessage(rollback.error) : null}
        onConfirm={() => rollback.mutate()}
      />
      <ArchiveFromMenu open={archiving} onOpenChange={setArchiving} name={row.name} archived={row.archived} skillSlug={row.skill_slug} computers={row.computers} />
    </div>
  )
}

function ArchiveFromMenu({ open, onOpenChange, name, archived, skillSlug, computers }: { open: boolean; onOpenChange: (o: boolean) => void; name: string; archived: boolean; skillSlug: string; computers: number }) {
  const qc = useQueryClient()
  const go = useMutation({
    mutationFn: () => (archived ? unarchiveSkill(skillSlug) : archiveSkill(skillSlug)),
    onSuccess: () => { onOpenChange(false); qc.invalidateQueries({ queryKey: ['workflows-summary'] }); qc.invalidateQueries({ queryKey: ['groups-summary'] }) },
  })
  return (
    <ConfirmSheet
      open={open}
      onOpenChange={onOpenChange}
      title={archived ? 'Restore this workflow?' : 'Archive this workflow?'}
      sentence={archived ? `Restore ${name}? It goes back to its group’s computers at the next sync.` : `Archive ${name}? It leaves ${computers} computer${computers === 1 ? '' : 's'} at the next sync. Its history stays and you can restore it any time.`}
      confirmLabel={archived ? 'Restore' : 'Archive'}
      destructive={!archived}
      pending={go.isPending}
      error={go.error ? errorMessage(go.error) : null}
      onConfirm={() => go.mutate()}
    />
  )
}
