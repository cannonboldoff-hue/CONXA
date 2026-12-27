import { useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { Bug, Map as MapIcon, Plus, Search, ChevronDown, ChevronRight } from 'lucide-react'
import { WorkflowMenu } from '@/components/WorkflowMenu'
import { groupReviewLabel } from '@/api/groupsApi'
import { useWorkflowMarks } from '@/hooks/useWorkflowMarks'
import { useShellData, type ShellGroup, type ShellWorkflow } from '@/hooks/useShellData'
import { StatusGlyph } from '@/components/shell/StatusGlyph'
import { FOCUS, Kbd, NavItem, REST, ROW, SELECTED } from '@/components/shell/navStyles'
import { useShellStore } from '@/store/shellStore'
import { cn } from '@/lib/utils'
import { mod } from '@/lib/platform'

function WorkflowRow({ w: { workflow, kind, note } }: { w: ShellWorkflow }) {
  const { pathname } = useLocation()
  const active = pathname === `/w/${workflow.id}`
  const old = workflow.old_versions ?? 0
  return (
    <>
    {Array.from({ length: old }, (_, i) => `/w/${workflow.id}/v/${i + 1}`).map((to, i) => (
      <li key={to}>
        <NavLink to={to} className={cn(ROW, FOCUS, 'items-start py-1.5', pathname === to ? SELECTED : REST)}>
          <span className="min-w-0 pl-[1.375rem]">
            <span className="block truncate">{workflow.name} · Version {i + 1}</span>
            <span className="block truncate text-xs text-[#8e8e8e]">Read only</span>
          </span>
        </NavLink>
      </li>
    ))}
    <li className="group/wf relative">
      <NavLink
        to={`/w/${workflow.id}`}
        className={cn(ROW, FOCUS, 'items-start py-1.5 pr-8', active ? SELECTED : REST)}
      >
        <span className="mt-[3px]"><StatusGlyph kind={kind} /></span>
        <span className="min-w-0">
          <span className="block truncate">{workflow.name}{old > 0 && ` · Version ${old + 1}`}</span>
          {note && <span className="block truncate text-xs text-[#8e8e8e]">{note}</span>}
        </span>
      </NavLink>
      <WorkflowMenu
        workflowId={workflow.id}
        workflowName={workflow.name}
        className="absolute right-1 top-1.5 opacity-0 focus-visible:opacity-100 group-hover/wf:opacity-100"
      />
    </li>
    </>
  )
}

/** The group's name opens its page; the arrow only folds the workflows under it. */
function GroupBlock({ g, rail }: { g: ShellGroup; rail: boolean }) {
  const [open, setOpen] = useState(true)
  const { pathname } = useLocation()
  const to = `/groups/${encodeURIComponent(g.group.id)}`
  const tone = pathname === to ? SELECTED : REST
  const attention = g.workflows.filter((w) => w.kind === 'warn' || w.kind === 'fail').length

  if (rail) {
    return (
      <NavLink to={to} title={g.group.name} className={cn(ROW, FOCUS, 'justify-center px-0', tone)}>
        <StatusGlyph kind={g.kind} label={g.group.name} />
      </NavLink>
    )
  }

  return (
    <div>
      <div className={cn(ROW, 'gap-1 px-1', tone)}>
        <button
          type="button"
          aria-label={open ? `Collapse ${g.group.name}` : `Expand ${g.group.name}`}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className={cn('rounded-[6px] p-1 outline-none', FOCUS)}
        >
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>
        <NavLink to={to} className={cn('flex min-w-0 flex-1 items-center gap-2 rounded-[6px] outline-none', FOCUS)}>
          <span className="truncate">{g.group.name}</span>
          {groupReviewLabel(g.group) && (
            <span className="shrink-0 text-[11px] text-amber-300/90">{groupReviewLabel(g.group)}</span>
          )}
        </NavLink>
        {attention > 0 && (
          <span className="flex items-center gap-1 pr-1.5 text-[0.6875rem] font-medium text-[#8e8e8e]">
            <StatusGlyph kind="warn" label={`${attention} need you`} />
            {attention}
          </span>
        )}
      </div>
      {open && (
        <ul className="ml-4 mt-0.5 space-y-0.5 border-l border-[var(--border-subtle)] pl-1.5">
          {g.workflows.length === 0 && <li className="px-2.5 py-1 text-xs text-[#8e8e8e]">No workflows yet</li>}
          {g.workflows.map((w) => <WorkflowRow key={w.workflow.id} w={w} />)}
        </ul>
      )}
    </div>
  )
}

/** The Builder tab: make a workflow, then follow it through its group. */
export function BuilderNav({ rail }: { rail: boolean }) {
  const { groups: allGroups, loading } = useShellData()
  const { pinned, archived } = useWorkflowMarks()
  // Archived workflows leave the sidebar; pinned ones also appear in their own section on top.
  const groups = allGroups.map((g) => ({ ...g, workflows: g.workflows.filter((w) => !archived.has(w.workflow.id)) }))
  const pinnedRows = groups.flatMap((g) => g.workflows).filter((w) => pinned.has(w.workflow.id))
  const setSearchOpen = useShellStore((s) => s.setSearchOpen)

  return (
    <>
      <nav className="space-y-0.5 px-2" aria-label="Builder">
        <NavItem to="/new" icon={Plus} label="New workflow" rail={rail} />
        <NavItem to="/app-maps" icon={MapIcon} label="App maps" rail={rail} />
        <button
          type="button"
          title={rail ? mod('Search (Ctrl K)') : undefined}
          onClick={() => setSearchOpen(true)}
          className={cn(ROW, FOCUS, REST, 'w-full', rail && 'justify-center px-0')}
        >
          <Search className="size-4 shrink-0" />
          {!rail && (<><span>Search</span><Kbd>{mod('Ctrl K')}</Kbd></>)}
        </button>
      </nav>
      <div className="mt-3 min-h-0 flex-1 space-y-4 overflow-y-auto px-2 pb-3">
        {!rail && pinnedRows.length > 0 && (
          <section aria-label="Pinned">
            <h2 className="px-2.5 pb-1 text-sm font-medium text-[#8e8e8e]">Pinned</h2>
            <ul className="space-y-0.5">{pinnedRows.map((w) => <WorkflowRow key={w.workflow.id} w={w} />)}</ul>
          </section>
        )}
        <section aria-label="Groups">
          <div className="space-y-0.5">
            {loading && !groups.length && (
              <div className="space-y-1.5 px-2.5" aria-hidden>
                {[0, 1, 2].map((i) => <div key={i} className="h-6 animate-pulse rounded-[6px] bg-white/[0.05]" />)}
              </div>
            )}
            {groups.map((g) => <GroupBlock key={g.group.id} g={g} rail={rail} />)}
          </div>
        </section>
      </div>
      <nav className="px-2 pb-2" aria-label="Help">
        <NavItem to="/report-bug" icon={Bug} label="Report a bug" rail={rail} />
      </nav>
    </>
  )
}
