'use client'
import { errorMessage } from '@/lib/apiBase'
import { formatEpochDateTime, titleCase } from '@/lib/format'
import { queryKeys } from '@/lib/queryKeys'

import { useMemo, useState, type ComponentType } from 'react'
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import Link from 'next/link'
import { fetchFleetHealth, fetchWorkflowsSummary } from '@/api/adminApi'
import { fetchAuditEvents, type AuditEvent, type AuditFilters } from '@/api/productApi'
import { PageHeader } from '@/components/layout/PageHeader'
import { EmptyState, ErrorState, LoadingState } from '@/components/product/ProductPrimitives'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import {
  Activity,
  Clock3,
  Database,
  Download,
  Filter,
  RefreshCw,
  Search,
  ShieldCheck,
  UserRound,
} from 'lucide-react'

const ALL_ACTIONS = 'all'
const FIELD = 'h-9 border-white/10 bg-[#111] text-zinc-100'

const formatAction = titleCase
const formatTime = formatEpochDateTime

const KNOWN_ACTIONS = [
// Sent by the computer (conxa_core/audit_events.py); listed so they can be filtered before the first one happens.
  'wf_created',
  'recording_finished',
  'compiled',
  'draft_saved',
  'question_answered',
  'test_finished',
  'approved',
  'archived',
  'unarchived',
  'renamed',
  'deleted',
  'run_started',
  'run_paused',
  'run_resumed',
  'run_finished',
  'run_stopped',
  'run_waiting',
  'bucket_saved',
  'sign_in_expired',
  'schedule_created',
  'schedule_changed',
  'schedule_removed',
  'schedule_paused',
  'update_applied',
  'sync_failed',
  'ai_job',
  'ai_setting_changed',
  'group_access_change',
  'group_delete',
  'group_restore',
  'legal.accepted',
  'package_release_updated',
  'person_invite',
  'person_revoke',
  'person_update',
  'publish',
  'release',
  'release_reject',
  'rollback',
  'run_failed',
  'run_ok',
  'sync_storage_changed',
  'workflow_create',
  'workflow_delete',
]

function formatRelative(value: number) {
  const diff = Date.now() - value * 1000
  if (diff < 60_000) return 'just now'
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)}h ago`
  return `${Math.floor(diff / 86_400_000)}d ago`
}

function eventSearchText(event: AuditEvent) {
  return [
    event.id,
    event.actor,
    event.user_id,
    event.action,
    event.resource_type,
    event.resource_id,
    JSON.stringify(event.metadata ?? {}),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

function csvEscape(value: unknown) {
  const text = typeof value === 'string' ? value : JSON.stringify(value ?? '')
  return `"${text.replace(/"/g, '""')}"`
}

function downloadCsv(rows: AuditEvent[]) {
  const headers = ['time', 'action', 'resource_type', 'resource_id', 'actor', 'user_id', 'event_id', 'metadata']
  const lines = rows.map((event) =>
    [
      new Date(event.created_at * 1000).toISOString(),
      event.action,
      event.resource_type,
      event.resource_id ?? '',
      event.actor ?? '',
      event.user_id,
      event.id,
      event.metadata ?? {},
    ]
      .map(csvEscape)
      .join(','),
  )
  const blob = new Blob([[headers.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `conxa-audit-${new Date().toISOString().slice(0, 10)}.csv`
  link.click()
  URL.revokeObjectURL(url)
}

function SummaryMetric({
  label,
  value,
  detail,
  icon: Icon,
}: {
  label: string
  value: string
  detail: string
  icon: ComponentType<{ className?: string }>
}) {
  return (
    <div className="rounded-lg border border-white/8 bg-white/[0.025] p-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-medium text-zinc-500">{label}</p>
        <div className="flex size-8 items-center justify-center rounded-lg bg-white/[0.04] text-zinc-400">
          <Icon className="size-4" />
        </div>
      </div>
      <p className="mt-3 truncate text-2xl font-semibold tracking-tight text-white">{value}</p>
      <p className="mt-1 truncate text-xs text-zinc-600">{detail}</p>
    </div>
  )
}

function ActionBadge({ action }: { action: string }) {
  const normalized = action.toLowerCase()
  const className =
    normalized.includes('publish') || normalized.includes('create') || normalized.includes('build')
      ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-200'
      : normalized.includes('delete') || normalized.includes('archive') || normalized.includes('cancel')
        ? 'border-red-500/25 bg-red-500/10 text-red-200'
        : normalized.includes('billing') || normalized.includes('checkout')
          ? 'border-amber-500/25 bg-amber-500/10 text-amber-200'
          : 'border-blue-500/25 bg-blue-500/10 text-blue-200'

  return (
    <Badge variant="outline" className={className}>
      {formatAction(action)}
    </Badge>
  )
}

const RUN_WHY: Record<string, string> = {
  sign_in: 'it needed a sign-in',
  auth_failure: 'it needed a sign-in',
  element_moved: 'it could not find something on the page',
  popup: 'a pop-up it was not taught appeared',
  slow_or_unreachable: 'the website was slow or unreachable',
  unconfirmed: 'it could not confirm the work finished',
  input: 'an input was missing or wrong',
  stopped_by_person: 'it was stopped',
  stopped_safely: 'it stopped itself to stay safe',
}

/** One plain sentence for a run event, or null for any other event (which keeps its badge and details). */
export function runSentence(event: AuditEvent): string | null {
  const meta = (event.metadata ?? {}) as Record<string, unknown>
  const who = event.actor_name ?? event.actor ?? 'Someone'
  const flow = `“${String(meta.workflow_name ?? meta.skill ?? event.resource_id ?? 'a workflow')}”`
  const code = String(meta.kind || meta.reason || '')
  const why = RUN_WHY[code] ? `: ${RUN_WHY[code]}` : ''
  const test = meta.test ? ' (a test)' : ''
  switch (event.action) {
    case 'schedule_created':
    case 'schedule_changed':
    case 'schedule_removed':
    case 'schedule_paused':
      return meta.skill ? `${who} ${event.action.replace('schedule_', '')} a schedule for ${flow}.` : null
    case 'run_started':
      return `${who} started ${flow}.`
    case 'run_paused':
      return `${who}’s run of ${flow} is waiting for a decision.`
    case 'run_stopped':
      return `${who} stopped ${flow}.`
    case 'run_ok':
      return `${who}’s run of ${flow} worked${test}.`
    case 'run_failed':
      return `${who}’s run of ${flow} did not finish${why}${test}.`
    case 'run_finished':
      return meta.result === 'failed' ? `${who}’s run of ${flow} did not finish${why}.` : `${who}’s run of ${flow} finished.`
    case 'ai_job': {
      const job = ({ chat: 'a chat message', compile: 'building a workflow', edit: 'an edit', list_match: 'matching list columns', ai_fix: 'a fix' } as Record<string, string>)[String(meta.job)] ?? 'a job'
      const at = Number(meta.started_at) > 0 ? ` at ${formatEpochDateTime(Number(meta.started_at))}` : ''
      return `${who} used the ${String(meta.source) === 'company' ? 'company’s own' : String(meta.source) === 'local' ? 'on-computer' : 'Conxa'} AI for ${job}${at}. This is not a run.`
    }
    default:
      return null
  }
}

function MetadataPreview({ metadata }: { metadata: Record<string, unknown> }) {
  // "unknown" and blank values say nothing; a time is shown as a time, not as milliseconds.
  const keys = Object.keys(metadata ?? {}).filter((k) => metadata[k] !== 'unknown' && metadata[k] !== '')
  if (keys.length === 0) return <span className="text-zinc-600">No metadata</span>
  const show = (key: string) => (key === 'at' && Number(metadata[key]) > 1e12 ? formatEpochDateTime(Number(metadata[key]) / 1000) : String(metadata[key]).slice(0, 40))

  return (
    <div className="flex max-w-md flex-wrap gap-1.5">
      {keys.map((key) => (
        <Badge key={key} variant="outline" className="border-white/10 bg-white/[0.035] font-mono text-[11px] text-zinc-400">
          {key}: {show(key)}
        </Badge>
      ))}
    </div>
  )
}

function AuditTable({ rows }: { rows: AuditEvent[] }) {
  if (rows.length === 0) {
    return <EmptyState title="No audit events match the current filters" description="Try a broader search or action filter." />
  }

  return (
    <Card className="border-white/8 bg-white/[0.025] shadow-none">
      <CardHeader className="border-b border-white/6 pb-3">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold text-white">
          <ShieldCheck className="size-4 text-zinc-400" />
          Audit Events
          <span className="ml-auto text-xs font-normal text-zinc-600">{rows.length} visible</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        <div className="overflow-x-auto">
          <table className="min-w-[58rem] w-full text-left text-sm">
            <thead className="border-b border-white/6 bg-black/20 text-xs text-zinc-500">
              <tr>
                <th className="px-4 py-3 font-medium">Time</th>
                <th className="px-4 py-3 font-medium">Action</th>
                <th className="px-4 py-3 font-medium">Resource</th>
                <th className="px-4 py-3 font-medium">Actor</th>
                <th className="px-4 py-3 font-medium">Metadata</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/6">
              {rows.map((event) => (
                <tr key={event.id} className="hover:bg-white/[0.025]">
                  <td className="px-4 py-3 align-top">
                    <p className="whitespace-nowrap text-zinc-200">{formatTime(event.created_at)}</p>
                    <p className="mt-0.5 text-xs text-zinc-600">{formatRelative(event.created_at)}</p>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <ActionBadge action={event.action} />
                    {runSentence(event) ? <p className="mt-1.5 max-w-xs text-sm text-zinc-300">{runSentence(event)}</p> : null}
                  </td>
                  <td className="px-4 py-3 align-top">
                    <p className="font-medium text-zinc-200">{event.resource_type}</p>
                    {event.resource_id ? <p className="mt-0.5 max-w-56 truncate font-mono text-xs text-zinc-600">{event.resource_id}</p> : null}
                  </td>
                  <td className="px-4 py-3 align-top">
                    {event.actor_name ? <p className="max-w-44 truncate text-sm text-zinc-200">{event.actor_name}</p> : null}
                    <p className="max-w-44 truncate font-mono text-xs text-zinc-400">{event.actor ?? event.user_id}</p>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <details>
                      <summary className="cursor-pointer text-xs text-zinc-500 hover:text-zinc-300">Details</summary>
                      <div className="mt-2 space-y-1.5">
                        <MetadataPreview metadata={event.metadata} />
                        <p className="font-mono text-[11px] text-zinc-700">{event.id}</p>
                      </div>
                    </details>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  )
}

export function AuditPage() {
  const [search, setSearch] = useState('')
  const [action, setAction] = useState(ALL_ACTIONS)
  const [person, setPerson] = useState('')
  const [workflow, setWorkflow] = useState('')
  const [outcome, setOutcome] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const filters: AuditFilters = {
    person: person.trim(),
    workflow: workflow.trim(),
    outcome: (outcome || undefined) as AuditFilters['outcome'],
    since: from ? new Date(`${from}T00:00:00`).getTime() / 1000 : undefined,
    until: to ? new Date(`${to}T23:59:59`).getTime() / 1000 : undefined,
  }
  const auditQ = useInfiniteQuery({
    queryKey: queryKeys.auditEvents(JSON.stringify(filters)),
    queryFn: ({ pageParam }) => fetchAuditEvents(200, filters, pageParam),
    initialPageParam: '',
    getNextPageParam: (last) => last.older_month ?? undefined,
    placeholderData: keepPreviousData,
  })

  // The record holds a workflow's id; the person reads its name (T-UX-18).
  const namesQ = useQuery({ queryKey: ['workflows-summary', '30d'], queryFn: () => fetchWorkflowsSummary('30d'), retry: false })
  const events = useMemo(() => {
    const names = new Map((namesQ.data?.rows ?? []).map((row) => [row.skill_slug, row.name]))
    return (auditQ.data?.pages.flatMap((page) => page.audit_events) ?? []).map((event) => {
      const name = names.get(String((event.metadata as Record<string, unknown> | undefined)?.skill ?? event.resource_id ?? ''))
      return name ? { ...event, metadata: { ...event.metadata, workflow_name: name } } : event
    })
  }, [auditQ.data?.pages, namesQ.data])
  // Every action is listed, so "access changed" or "revoked" can be looked for before the first one happens.
  const actions = useMemo(
    () => Array.from(new Set([...KNOWN_ACTIONS, ...events.map((event) => event.action)])).sort(),
    [events],
  )

  const filteredRows = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase()
    return events.filter((event) => {
      if (action !== ALL_ACTIONS && event.action !== action) return false
      if (!normalizedSearch) return true
      return eventSearchText(event).includes(normalizedSearch)
    })
  }, [action, events, search])

  // The week's count of every run that did not finish, from the same numbers as the Dashboard (UX-61): the latest 200
  // records, which this page holds, can miss most of them.
  const weekQ = useQuery({ queryKey: ['fleet', '7d'], queryFn: () => fetchFleetHealth('7d'), retry: false })
  const unfinished = weekQ.data ? weekQ.data.failed + weekQ.data.needed_person : null

  const summary = useMemo(() => {
    const uniqueUsers = new Set(events.map((event) => event.actor || event.user_id).filter(Boolean))
    const resources = new Set(events.map((event) => event.resource_type).filter(Boolean))
    const latest = events.reduce<AuditEvent | null>((current, event) => {
      if (!current || event.created_at > current.created_at) return event
      return current
    }, null)
    const failures = events.filter((event) => event.action === 'run_failed' || (event.action === 'run_finished' && event.metadata?.result === 'failed'))
    const known = failures.filter((event) => event.metadata?.kind && event.metadata.kind !== 'unknown')
    // Known share per week for the last four weeks, newest first: the number should climb as rules are added.
    const week = 7 * 86_400
    const nowS = Date.now() / 1000
    const trend = [0, 1, 2, 3].map((n) => {
      const inWeek = failures.filter((e) => nowS - e.created_at >= n * week && nowS - e.created_at < (n + 1) * week)
      const knownIn = inWeek.filter((e) => e.metadata?.kind && e.metadata.kind !== 'unknown')
      return inWeek.length ? `${Math.round((knownIn.length / inWeek.length) * 100)}%` : '–'
    })
    return {
      trend,
      failures: failures.length,
      knownShare: failures.length ? Math.round((known.length / failures.length) * 100) : null,
      total: events.length,
      users: uniqueUsers.size,
      resources: resources.size,
      latest,
    }
  }, [events])

  return (
    <div className="h-full overflow-y-auto">
      <PageHeader
        title="Audit"
        description="Workspace activity trail. Entries cannot be edited or deleted."
        info="Everything that happened in this workspace: workflows, releases, billing and admin changes."
        actions={
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
              onClick={() => auditQ.refetch()}
              disabled={auditQ.isFetching}
            >
              <RefreshCw className={auditQ.isFetching ? 'size-3.5 animate-spin' : 'size-3.5'} />
              Refresh
            </Button>
            <Button
              type="button"
              size="sm"
              className="bg-blue-600 text-white hover:bg-blue-500"
              onClick={() => downloadCsv(filteredRows)}
              disabled={filteredRows.length === 0}
            >
              <Download className="size-3.5" />
              Export CSV
            </Button>
          </>
        }
      />

      <div className="mx-auto w-full max-w-7xl space-y-4 px-4 py-4 sm:px-6">
        {auditQ.isLoading ? <LoadingState /> : null}
        {auditQ.isError && errorMessage(auditQ.error) === 'ops_tier_required' ? (
          <EmptyState
            title="Audit log isn't on your plan"
            description="The workspace history is a Team-plan feature."
            action={
              <Button asChild size="sm" variant="outline" className="border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]">
                <Link href="/billing">View plans</Link>
              </Button>
            }
          />
        ) : auditQ.isError ? (
          <ErrorState message={errorMessage(auditQ.error)} />
        ) : null}
        {auditQ.data ? (
          <>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <SummaryMetric label="Events loaded" value={String(summary.total)} detail="Latest 200 records" icon={Activity} />
              <SummaryMetric label="Actors" value={String(summary.users)} detail="People and computers" icon={UserRound} />
              <SummaryMetric
                label="Runs that did not finish this week"
                value={unfinished === null ? '–' : unfinished === 0 ? 'None' : `${unfinished} run${unfinished === 1 ? '' : 's'}`}
                detail={
                  summary.failures >= 5 && summary.knownShare !== null
                    ? `The cause is known for ${summary.knownShare}% of the failed runs. Share by week, this week first: ${summary.trend.join(' · ')}`
                    : weekQ.data ? `${weekQ.data.failed} failed, ${weekQ.data.needed_person} needed a person. Same count as the Dashboard.` : ''
                }
                icon={Database}
              />
              <SummaryMetric
                label="Latest event"
                value={summary.latest ? formatRelative(summary.latest.created_at) : 'None'}
                detail={summary.latest ? formatAction(summary.latest.action) : 'No events found'}
                icon={Clock3}
              />
            </div>

            <div className="flex flex-col gap-2 rounded-lg border border-white/8 bg-black/20 p-2 sm:flex-row sm:items-center">
              <label className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-zinc-500" />
                <Input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search action, actor, resource, or metadata"
                  className="h-9 border-white/10 bg-white/[0.03] pl-9 text-zinc-100"
                />
              </label>
              <label className="flex min-w-52 items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-zinc-400">
                <Filter className="size-4 text-zinc-500" />
                <select
                  value={action}
                  onChange={(event) => setAction(event.target.value)}
                  className="min-w-0 flex-1 bg-transparent text-sm text-zinc-200 outline-none"
                >
                  <option value={ALL_ACTIONS}>All actions</option>
                  {actions.map((item) => (
                    <option key={item} value={item}>
                      {formatAction(item)}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="grid gap-2 sm:grid-cols-5" role="group" aria-label="Filters">
              <Input aria-label="Person" placeholder="Person" value={person} onChange={(e) => setPerson(e.target.value)} className={FIELD} />
              <Input aria-label="Workflow" placeholder="Workflow" value={workflow} onChange={(e) => setWorkflow(e.target.value)} className={FIELD} />
              <select aria-label="Run outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)} className={`${FIELD} rounded-lg border px-3 text-sm`}>
                <option value="">Any outcome</option>
                <option value="ok">Runs that finished</option>
                <option value="failed">Runs that did not</option>
              </select>
              <Input aria-label="From date" type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={FIELD} />
              <Input aria-label="To date" type="date" value={to} onChange={(e) => setTo(e.target.value)} className={FIELD} />
            </div>

            <AuditTable rows={filteredRows} />
            {auditQ.hasNextPage ? (
              <div className="flex justify-center pt-3">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
                  onClick={() => auditQ.fetchNextPage()}
                  disabled={auditQ.isFetchingNextPage}
                >
                  {auditQ.isFetchingNextPage ? 'Loading…' : 'Show older'}
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  )
}
