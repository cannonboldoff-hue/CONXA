import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { PageHeader } from '@/components/layout/PageHeader'
import { HumanEditPoolBadge } from '@/components/EntitlementMeters'
import type { WorkflowResponse } from '@/types/workflow'
import {
  deleteStep,
  errorMessage,
  fetchMetrics,
  fetchSkillList,
  fetchWorkflow,
  postInsertStep,
  postReorder,
  postSignOff,
  redoWorkflow,
  undoWorkflow,
} from '@/api/workflowApi'
import { fetchWorkflows, normalizeWorkflowList } from '@/api/workflowsApi'
import { EditConversationPanel } from '@/components/conversation/EditConversationPanel'
import { flowRerecordFrom, flowTestPrepare } from '@/api/conversationApi'
import { useShellData } from '@/hooks/useShellData'
import { compactStepLabel } from '@/lib/workflowViewerHelpers'
import { ReviewQuestionsDialog } from '@/components/ReviewQuestionsDialog'
import { WorkflowViewer } from '@/components/WorkflowViewer'
import { LeftOutStepsBar } from '@/components/LeftOutStepsBar'
import { UnsavedChangeGuard } from '@/components/UnsavedChangeGuard'
import { StepEditor, type StepEditorHandle } from '@/components/StepEditor'
import { useEditorStore } from '@/store/editorStore'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { editorHelp } from '@/lib/editorHelp'
import { cn } from '@/lib/utils'
import {
  BadgeCheck,
  ChevronDown,
  Lightbulb,
  Map as MapIcon,
  Redo2,
  GitBranch,
  Video,
  SlidersHorizontal,
  Undo2,
  Wrench,
} from 'lucide-react'
import { IS_MAC, mod } from '@/lib/platform'
import { EditSkillLanding, EditorLoadError, EditorLoading, EditorNoData } from './humanEdit/EditorStartStates'
import { ToolPaneDialog, type ToolPane, type ToolPaneKey } from './humanEdit/ToolPaneDialog'


export function HumanEditPage() {
  const EDITOR_SIDEBAR_WIDTH_KEY = 'ai-native-editor-sidebar-width'
  const EDITOR_SIDEBAR_MIN = 280
  const EDITOR_SIDEBAR_MAX = 560
  const { skillId } = useParams<{ skillId: string }>()
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const fromPath = searchParams.get('from') ? decodeURIComponent(searchParams.get('from')!) : null
  const qc = useQueryClient()
  // The workflow this skill belongs to — Human Edit's conversation is that workflow's own thread, so
  // what is said and decided here is on the same page as everything else that happened to it.
  const { workflowsById } = useShellData()
  const convWorkflow = useMemo(
    () => [...workflowsById.values()].find((w) => w.workflow.skill_id === skillId)?.workflow ?? null,
    [workflowsById, skillId],
  )
  const fromConversation = Boolean(convWorkflow && fromPath?.startsWith('/w/'))
  const [flowStatus, setFlowStatus] = useState('Load a saved skill to edit, or go home to record a new one.')
  const [resumePick, setResumePick] = useState('')
  const [manualSkillId, setManualSkillId] = useState('')
  const [workflowPaneWidth, setWorkflowPaneWidth] = useState(340)
  const [isResizingPane, setIsResizingPane] = useState(false)
  const [openTool, setOpenTool] = useState<ToolPaneKey | null>(null)
  const [metrics, setMetrics] = useState<Record<string, unknown> | null>(null)
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false)
  const splitPaneRef = useRef<HTMLDivElement | null>(null)
  const stepEditorRef = useRef<StepEditorHandle>(null)
  const openedStepRef = useRef(false)
  const selected = useEditorStore((s) => s.selectedStepIndex)
  const setValidationReport = useEditorStore((s) => s.setValidationReport)
  const setSelectedStepIndex = useEditorStore((s) => s.setSelectedStepIndex)
  const canUndo = useEditorStore((s) => s.canUndo)
  const canRedo = useEditorStore((s) => s.canRedo)
  const dirtyCount = useEditorStore((s) => s.dirtySteps.size)
  const setHistoryState = useEditorStore((s) => s.setHistoryState)
  const resetHistory = useEditorStore((s) => s.resetHistory)

  // Only used by the "Resume a skill" picker on the no-skill-selected landing state
  // below — skip the full skills-directory scan entirely when a skill is already
  // open (e.g. arriving here via a "Review" link), since the result is unused then.
  const skillsListQ = useQuery({
    queryKey: ['skillList'],
    queryFn: fetchSkillList,
    staleTime: 60_000,
    enabled: !skillId,
  })

  const q = useQuery({
    queryKey: ['workflow', skillId],
    queryFn: () => fetchWorkflow(skillId as string),
    enabled: Boolean(skillId),
    staleTime: 30_000,
  })

  const version = Number((q.data?.package_meta.version as number) ?? 0)
  const savedSkills = skillsListQ.data?.skills ?? []

  const onWorkflowUpdated = useCallback(
    (wf: WorkflowResponse) => {
      if (!skillId) return
      qc.setQueryData(['workflow', skillId], wf)
    },
    [qc, skillId],
  )

  // Shared by Back, Recompile and Approve — lands on this skill's workflow group page
  // (recompile + testing live there), falling back to the workflows list if it can't be found.
  const goToOwnerGroup = useCallback(async () => {
    try {
      const list = normalizeWorkflowList(await fetchWorkflows())
      const owner = list.find((wf) => wf.skill_id === skillId)
      navigate(owner ? `/groups/${encodeURIComponent(owner.group_id)}` : '/chat')
    } catch {
      navigate(fromPath ?? '/chat')
    }
  }, [skillId, fromPath, navigate])

  const currentStep = useMemo(() => {
    if (!q.data || selected === null) return null
    return q.data.steps.find((s) => s.step_index === selected) ?? null
  }, [q.data, selected])

  useEffect(() => {
    if (skillId) {
      setFlowStatus('Editing workflow.')
      resetHistory()
    }
  }, [skillId, resetHistory])

  const onHistoryUpdate = useCallback(
    (canUndo: boolean, canRedo: boolean) => setHistoryState(canUndo, canRedo),
    [setHistoryState],
  )

  useEffect(() => {
    if (!q.data) return
    if (q.data.steps.length === 0) {
      setSelectedStepIndex(null)
      return
    }
    // A chat link can ask for a step (?step=N): honour it once per page load, before the default pick.
    const wanted = Number(searchParams.get('step'))
    if (!openedStepRef.current && searchParams.get('step') !== null && q.data.steps.some((s) => s.step_index === wanted)) {
      openedStepRef.current = true
      setSelectedStepIndex(wanted)
      return
    }
    if (selected === null || !q.data.steps.some((step) => step.step_index === selected)) {
      setSelectedStepIndex(q.data.steps[0].step_index)
    }
  }, [q.data, selected, setSelectedStepIndex, searchParams])

  useEffect(() => {
    const stored = window.localStorage.getItem(EDITOR_SIDEBAR_WIDTH_KEY)
    if (!stored) return
    const parsed = Number.parseInt(stored, 10)
    if (Number.isNaN(parsed)) return
    setWorkflowPaneWidth(Math.max(EDITOR_SIDEBAR_MIN, Math.min(EDITOR_SIDEBAR_MAX, parsed)))
  }, [])

  useEffect(() => {
    window.localStorage.setItem(EDITOR_SIDEBAR_WIDTH_KEY, String(workflowPaneWidth))
  }, [workflowPaneWidth])

  useEffect(() => {
    if (!isResizingPane) return
    const onMouseMove = (event: MouseEvent) => {
      const rect = splitPaneRef.current?.getBoundingClientRect()
      if (!rect) return
      const proposed = event.clientX - rect.left
      const nextWidth = Math.max(EDITOR_SIDEBAR_MIN, Math.min(EDITOR_SIDEBAR_MAX, proposed))
      setWorkflowPaneWidth(nextWidth)
    }
    const onMouseUp = () => {
      setIsResizingPane(false)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
    document.body.style.cursor = 'col-resize'
    document.body.style.userSelect = 'none'
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('mouseup', onMouseUp)
    return () => {
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('mouseup', onMouseUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
  }, [isResizingPane])

  const handleUndo = useCallback(async () => {
    if (!skillId || !canUndo) return
    try {
      const r = await undoWorkflow(skillId)
      onWorkflowUpdated(r.workflow)
      setHistoryState(r.can_undo, r.can_redo)
      toast.success('Undone')
    } catch (err) {
      toast.error(errorMessage(err, 'Could not undo'))
    }
  }, [skillId, canUndo, onWorkflowUpdated, setHistoryState])

  // A change card in the conversation was applied or undone — those commands write the skill
  // directly, so reload the editor's copy (and its undo/redo flags) rather than guess.
  const onConversationChanged = useCallback(() => {
    if (!skillId) return
    void qc.invalidateQueries({ queryKey: ['workflow', skillId] })
  }, [qc, skillId])

  const handleRedo = useCallback(async () => {
    if (!skillId || !canRedo) return
    try {
      const r = await redoWorkflow(skillId)
      onWorkflowUpdated(r.workflow)
      setHistoryState(r.can_undo, r.can_redo)
      toast.success('Redone')
    } catch (err) {
      toast.error(errorMessage(err, 'Could not redo'))
    }
  }, [skillId, canRedo, onWorkflowUpdated, setHistoryState])

  useEffect(() => {
    if (!skillId) return
    const onKey = (e: KeyboardEvent) => {
      const ctrl = e.ctrlKey || e.metaKey
      if (!ctrl) return
      const tag = (document.activeElement as HTMLElement | null)?.tagName?.toLowerCase()
      const isEditable =
        tag === 'input' ||
        tag === 'textarea' ||
        (document.activeElement as HTMLElement | null)?.isContentEditable
      if (isEditable) return
      // Shift makes the key a capital Z, so compare in lower case (Cmd+Shift+Z is redo on a Mac).
      const key = e.key.toLowerCase()
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault()
        void handleUndo()
      } else if (key === 'y' || (key === 'z' && e.shiftKey)) {
        e.preventDefault()
        void handleRedo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [skillId, handleUndo, handleRedo])

  const onReorder = (newOrder: number[]) => {
    if (!skillId) return
    const prevSelected = useEditorStore.getState().selectedStepIndex
    postReorder(skillId, newOrder)
      .then((r) => {
        onWorkflowUpdated(r.workflow)
        if (r.can_undo !== undefined) setHistoryState(r.can_undo, r.can_redo ?? false)
        if (prevSelected !== null) {
          const newPos = newOrder.findIndex((origIdx) => origIdx === prevSelected)
          if (newPos !== -1) useEditorStore.getState().setSelectedStepIndex(newPos)
        }
      })
      .catch((err) => {
        toast.error(errorMessage(err, 'Could not reorder steps'))
        void q.refetch()
      })
  }

  const onDelete = async (index: number) => {
    if (!skillId) return
    if (index === selected) {
      const savedOk = await (stepEditorRef.current?.submitIfDirty() ?? Promise.resolve(true))
      if (!savedOk) {
        toast.error('Could not save the open step — fix errors before deleting.')
        return
      }
    }
    deleteStep(skillId, index)
      .then((r) => {
        onWorkflowUpdated(r.workflow)
        if (r.can_undo !== undefined) setHistoryState(r.can_undo, r.can_redo ?? false)
        useEditorStore.getState().reindexDirtyAfterDelete(index)
        const n = r.workflow.steps.length
        const sel = useEditorStore.getState().selectedStepIndex
        if (n === 0) {
          useEditorStore.getState().setSelectedStepIndex(null)
          return
        }
        if (sel === null) {
          useEditorStore.getState().setSelectedStepIndex(0)
          return
        }
        if (index < sel) useEditorStore.getState().setSelectedStepIndex(sel - 1)
        else if (index === sel) useEditorStore.getState().setSelectedStepIndex(Math.min(sel, n - 1))
      })
      .catch((err: Error) => {
        toast.error(errorMessage(err, 'Could not delete step'))
        void q.refetch()
      })
  }

  const onAddAction = async (actionKind: string) => {
    if (!skillId) return
    const savedOk = await (stepEditorRef.current?.submitIfDirty() ?? Promise.resolve(true))
    if (!savedOk) {
      toast.error('Could not save the open step before adding an action.')
      return
    }
    const currentSteps = q.data?.steps ?? []
    const insertAfter = selected === null ? (currentSteps.length > 0 ? currentSteps.length - 1 : null) : selected
    try {
      const res = await postInsertStep(skillId, {
        action_kind: actionKind,
        insert_after: insertAfter,
      })
      onWorkflowUpdated(res.workflow)
      if (res.can_undo !== undefined) setHistoryState(res.can_undo, res.can_redo ?? false)
      const nextIndex = insertAfter === null ? res.workflow.steps.length - 1 : insertAfter + 1
      useEditorStore.getState().setSelectedStepIndex(nextIndex)
      toast.success('Action added')
    } catch (err) {
      toast.error(errorMessage(err, 'Could not add action'))
    }
  }

  // From a workflow's conversation the primary action is Test changes: save the open step, put the test
  // card in the thread, and go back. Approval is not offered here — it follows a passing test, in the
  // conversation. (Reached from the group page instead, the legacy Approve below still applies.)
  const testChanges = async () => {
    if (!skillId || !convWorkflow) return
    const savedOk = await (stepEditorRef.current?.submitIfDirty() ?? Promise.resolve(true))
    if (!savedOk || useEditorStore.getState().dirtySteps.size > 0) {
      toast.error('Save the open step first — fix any errors or tap Save step, then test.')
      return
    }
    try {
      await flowTestPrepare(convWorkflow.id)
    } catch (err) {
      toast.error(errorMessage(err, 'Could not start a test — please try again.'))
      return
    }
    navigate(`/w/${convWorkflow.id}`)
  }

  /** Replay the workflow up to the open step and record the rest by hand; the result replaces this step
   *  and everything after it. Needs the open step saved first, so the replay runs what is on screen. */
  const rerecordFromHere = async (mode: 'replace' | 'branch' = 'replace') => {
    if (!skillId || !convWorkflow || selected === null) return
    const savedOk = await (stepEditorRef.current?.submitIfDirty() ?? Promise.resolve(true))
    if (!savedOk || useEditorStore.getState().dirtySteps.size > 0) {
      toast.error('Save the open step first, then record from it.')
      return
    }
    try {
      await flowRerecordFrom(skillId, selected, mode)
    } catch (err) {
      toast.error(errorMessage(err, 'Could not start recording from that step.'))
      return
    }
    navigate(`/w/${convWorkflow.id}`)
  }

  const approveWorkflow = async () => {
    if (!skillId) return
    const savedOk = await (stepEditorRef.current?.submitIfDirty() ?? Promise.resolve(true))
    if (!savedOk) {
      toast.error('Could not save the open step — fix errors or tap Save step, then try Approve.')
      return
    }
    const dirtySteps = useEditorStore.getState().dirtySteps
    if (dirtySteps.size > 0) {
      const label =
        dirtySteps.size === 1
          ? `step ${[...dirtySteps][0]}`
          : `${dirtySteps.size} steps (${[...dirtySteps].sort((a, b) => a - b).join(', ')})`
      toast.warning(`Still have unsaved changes on ${label} — switch to each and save before approving`)
      return
    }
    let signOff
    try {
      signOff = await postSignOff(skillId)
    } catch (err) {
      toast.error(errorMessage(err, 'Could not approve this workflow — please try again.'))
      return
    }
    setFlowStatus('Approved; your skill stays the same id and title on disk.')
    void qc.invalidateQueries({ queryKey: ['skillList'] })
    if (signOff.built) {
      toast.success(`${skillId} approved and built — test it from the group page.`)
    } else if (signOff.build_error) {
      toast.error(`Approved, but the package failed to build: ${signOff.build_error}`)
    } else {
      // Sign-off now always attempts a build scoped to this one workflow (see
      // cmd_sign_off_workflow) — a sibling workflow's readiness never blocks
      // it, so `waiting_on` is always empty and `built` is only false when
      // this workflow itself has no matching skill yet.
      toast.success(`${skillId} saved in place — same skill id as when you compiled from the recording.`)
    }
    // Land on the workflow's group page — testing lives there (WorkflowTestRow), not on a
    // dedicated Test Skill page anymore.
    await goToOwnerGroup()
  }

  const openSkillForEdit = useCallback(
    (id: string) => {
      const sid = id.trim()
      if (!sid) {
        setFlowStatus('Enter or choose a skill id.')
        toast.error('Enter or pick a skill id first.')
        return
      }
      setSelectedStepIndex(0)
      setValidationReport(null)
      setFlowStatus(`Opened skill ${sid} for editing.`)
      navigate(`/edit/${sid}`)
      void qc.invalidateQueries({ queryKey: ['workflow', sid] })
      void qc.invalidateQueries({ queryKey: ['skillList'] })
    },
    [qc, navigate, setSelectedStepIndex, setValidationReport],
  )

  const refreshMetrics = useCallback(() => {
    fetchMetrics()
      .then((data) => {
        setMetrics(data)
        toast.message('Metrics refreshed')
      })
      .catch((err: Error) => {
        setMetrics({ error: err.message })
        toast.error('Could not load metrics')
      })
  }, [])

  if (!skillId) {
    return (
      <EditSkillLanding
        skillsListQ={skillsListQ}
        savedSkills={savedSkills}
        resumePick={resumePick}
        setResumePick={setResumePick}
        manualSkillId={manualSkillId}
        setManualSkillId={setManualSkillId}
        openSkillForEdit={openSkillForEdit}
        flowStatus={flowStatus}
        diagnosticsOpen={diagnosticsOpen}
        setDiagnosticsOpen={setDiagnosticsOpen}
        metrics={metrics}
        refreshMetrics={refreshMetrics}
      />
    )
  }

  if (q.isLoading) {
    return <EditorLoading />
  }
  if (q.isError) {
    return <EditorLoadError error={q.error} fromPath={fromPath} />
  }
  if (!q.data) {
    return <EditorNoData fromPath={fromPath} />
  }

  const wf = q.data
  const skillTitle =
    typeof wf.package_meta.title === 'string' && wf.package_meta.title.trim()
      ? wf.package_meta.title.trim()
      : skillId
  const suggestionCount = wf.suggestions.length
  const splitPaneStyle = {
    ['--workflow-pane-width' as string]: `${workflowPaneWidth}px`,
  } as CSSProperties

  const toolPanes: ToolPane[] = [
    { key: 'suggestions', label: 'Suggestions', icon: Lightbulb, iconClass: 'text-amber-300', help: editorHelp.toolSuggestions, controls: 'suggestions-modal', count: suggestionCount },
    { key: 'variables', label: 'Input variables', icon: SlidersHorizontal, iconClass: 'text-sky-300', help: editorHelp.toolVariables, controls: 'variables-modal' },
    { key: 'workflowPlan', label: 'Workflow plan', icon: MapIcon, iconClass: 'text-violet-300', help: editorHelp.toolWorkflowPlan, controls: 'workflow-plan-modal' },
    { key: 'diagnostics', label: 'Diagnostics', icon: Wrench, iconClass: 'text-zinc-400', help: editorHelp.toolDiagnostics, controls: 'diagnostics-modal' },
  ]
  const activeTool = toolPanes.find((t) => t.key === openTool) ?? null
  // Workflow plan / Diagnostics use the redesigned 760px auto-height modal with a Close footer.
  const isCompactTool = activeTool?.key === 'workflowPlan' || activeTool?.key === 'diagnostics'
  const compileHealth = wf.compile_health
  const stepsBelowThreshold = compileHealth.steps_below_threshold ?? []
  const statusWord =
    compileHealth.status === 'failed' ? 'compile issues' : compileHealth.status === 'review_needed' ? 'review recommended' : null

  return (
    <TooltipProvider>
    <div className="flex h-full min-h-0 flex-col">
    <PageHeader
      title={skillTitle}
      description={
        <div className="flex max-w-full flex-nowrap items-center gap-x-1.5 overflow-hidden whitespace-nowrap text-sm text-zinc-500">
          <span>{wf.steps.length} step{wf.steps.length === 1 ? '' : 's'}</span>
          {statusWord && <span className="text-status-warn">· {statusWord}</span>}
        </div>
      }
      onBack={() => (fromPath ? navigate(fromPath) : void goToOwnerGroup())}
      backLabel={fromConversation ? 'Back to conversation' : undefined}
      inlineActions
      actions={
        <div className="flex items-center gap-2.5">
          {/* Sits in AppChrome's header row after the title (PageHeader's inlineActions):
              Workflow plan + Input variables launchers (Suggestions' old spot), the More
              menu (Suggestions, Diagnostics, credits), then the commit cluster
              (unsaved / undo-redo / Approve). */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-controls="workflow-plan-modal"
                className={cn(
                  'h-9 gap-1.5 px-3 text-zinc-300 hover:bg-white/[0.07] hover:text-white',
                  openTool === 'workflowPlan' && 'bg-brand/14 text-brand hover:bg-brand/18 hover:text-brand',
                )}
                onClick={() => setOpenTool('workflowPlan')}
              >
                <MapIcon className={cn('size-3.5 shrink-0', openTool !== 'workflowPlan' && 'text-violet-300')} />
                <span className="hidden sm:inline">Workflow plan</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Workflow plan</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-controls="variables-modal"
                className={cn(
                  'h-9 gap-1.5 px-3 text-zinc-300 hover:bg-white/[0.07] hover:text-white',
                  openTool === 'variables' && 'bg-brand/14 text-brand hover:bg-brand/18 hover:text-brand',
                )}
                onClick={() => setOpenTool('variables')}
              >
                <SlidersHorizontal className={cn('size-3.5 shrink-0', openTool !== 'variables' && 'text-sky-300')} />
                <span className="hidden sm:inline">Input variables</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Input variables</TooltipContent>
          </Tooltip>
          <div className="flex shrink-0 items-center gap-2.5">
          {dirtyCount > 0 && (
            <span
              className="hidden h-9 items-center gap-1.5 rounded-md border border-amber-400/25 bg-amber-400/10 px-2.5 text-[0.7rem] font-medium text-amber-200 sm:inline-flex"
              role="status"
              aria-live="polite"
            >
              <span className="size-1.5 rounded-full bg-amber-300" aria-hidden />
              {dirtyCount} unsaved
            </span>
          )}
          <div className="flex h-9 items-center overflow-hidden rounded-md border border-white/12 bg-white/[0.045]">
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-full rounded-none px-3 text-zinc-300 hover:bg-white/[0.07] hover:text-white disabled:opacity-30"
                  onClick={() => void handleUndo()}
                  disabled={!canUndo}
                  aria-label="Undo"
                >
                  <Undo2 className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{mod('Undo · Ctrl+Z')}</TooltipContent>
            </Tooltip>
            <div className="h-5 w-px bg-white/12" />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-full rounded-none px-3 text-zinc-300 hover:bg-white/[0.07] hover:text-white disabled:opacity-30"
                  onClick={() => void handleRedo()}
                  disabled={!canRedo}
                  aria-label="Redo"
                >
                  <Redo2 className="size-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{mod(IS_MAC ? 'Redo · Ctrl+Shift+Z' : 'Redo · Ctrl+Y')}</TooltipContent>
            </Tooltip>
          </div>
          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 gap-1.5 border-white/12 bg-white/[0.045] px-3 text-sm text-zinc-300 hover:bg-white/[0.08] hover:text-white"
              >
                More
                <ChevronDown className="size-3" aria-hidden />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56 p-1.5">
              {toolPanes
                .filter((t) => t.key !== 'variables' && t.key !== 'workflowPlan')
                .map((tool) => {
                  const Icon = tool.icon
                  return (
                    <button
                      key={tool.key}
                      type="button"
                      aria-controls={tool.controls}
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-zinc-200 hover:bg-white/[0.06]"
                      onClick={() => setOpenTool(tool.key)}
                    >
                      <Icon className={cn('size-3.5 shrink-0', tool.iconClass)} />
                      {tool.label}
                      {tool.key === 'suggestions' && (
                        <span className="ml-auto text-zinc-500">{suggestionCount}</span>
                      )}
                      {stepsBelowThreshold.length > 0 && tool.key === 'diagnostics' && (
                        <span className="ml-auto size-1.5 rounded-full bg-status-warn" aria-hidden />
                      )}
                    </button>
                  )
                })}
              <div className="my-1 h-px bg-white/10" />
              <div className="flex items-center justify-between px-2.5 py-1.5 text-xs text-zinc-500">
                AI usage credits
                <HumanEditPoolBadge className="h-auto border-0 bg-transparent p-0 text-zinc-300" />
              </div>
            </PopoverContent>
          </Popover>
          <div className="hidden h-7 w-px bg-white/15 sm:block" aria-hidden />
          {fromConversation && selected !== null && selected > 0 ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5 px-3 text-sm" onClick={() => void rerecordFromHere('replace')}>
                  <Video className="size-4" aria-hidden />
                  Record from here
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                Replay the workflow up to just before this step, then do the rest yourself — what you record replaces this step and the ones after it
              </TooltipContent>
            </Tooltip>
          ) : null}
          {fromConversation && selected !== null && selected > 0 ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button type="button" variant="outline" size="sm" className="h-9 gap-1.5 px-3 text-sm" onClick={() => void rerecordFromHere('branch')}>
                  <GitBranch className="size-4" aria-hidden />
                  Record another way
                </Button>
              </TooltipTrigger>
              <TooltipContent>
                For when the app sometimes goes a different way from this step (a different page, a different popup). Replay to just before it, record the other way, and the workflow keeps both and takes whichever the page offers
              </TooltipContent>
            </Tooltip>
          ) : null}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="brand"
                size="sm"
                className="ring-brand-ring/50 h-9 gap-1.5 px-4 text-sm font-semibold ring-1"
                onClick={() => void (fromConversation ? testChanges() : approveWorkflow())}
              >
                <BadgeCheck className="size-4" aria-hidden />
                {fromConversation ? 'Test changes' : 'Approve'}
              </Button>
            </TooltipTrigger>
            <TooltipContent>
              {fromConversation
                ? 'Save this step and test the workflow — you approve it from the conversation once a test passes'
                : 'Sign off this workflow — builds the package and returns to its group'}
            </TooltipContent>
          </Tooltip>
          </div>
        </div>
      }
    />
    {skillId && (
      <ReviewQuestionsDialog skillId={skillId} wf={wf} onWorkflowUpdated={onWorkflowUpdated} workflowId={convWorkflow?.id} />
    )}
    {skillId && (
      <LeftOutStepsBar
        skillId={skillId}
        onRestored={(r) => {
          onWorkflowUpdated(r.workflow)
          if (r.can_undo !== undefined) setHistoryState(r.can_undo, r.can_redo ?? false)
        }}
      />
    )}
    <div className="flex min-h-0 flex-1 border-t border-white/8">
    <div
      ref={splitPaneRef}
        className="relative grid flex-1 min-h-0 w-full min-w-0 grid-cols-1 overflow-hidden md:min-h-0 md:[grid-template-columns:var(--workflow-pane-width)_minmax(0,1fr)] md:items-stretch"
        style={splitPaneStyle}
      >
        <WorkflowViewer
          skillId={skillId}
          steps={wf.steps}
          stepsBelowThreshold={stepsBelowThreshold}
          onReorder={onReorder}
          onDelete={onDelete}
          onAddAction={(actionKind) => void onAddAction(actionKind)}
        />
        <div
          className="group absolute inset-y-0 z-20 hidden w-3 -translate-x-1/2 cursor-col-resize md:block"
          style={{ left: workflowPaneWidth }}
          onMouseDown={(event) => {
            event.preventDefault()
            setIsResizingPane(true)
          }}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize workflow sidebar"
        >
          <div className="mx-auto h-full w-px bg-white/10 transition-colors group-hover:bg-white/35 group-active:bg-white/45" />
        </div>
        <StepEditor
          key={currentStep?.id ?? 'empty-step-editor'}
          ref={stepEditorRef}
          step={currentStep}
          skillId={skillId}
          onWorkflowUpdated={onWorkflowUpdated}
          onHistoryUpdate={onHistoryUpdate}
        />
      </div>
    {convWorkflow && (
      <EditConversationPanel
        workflowId={convWorkflow.id}
        title={convWorkflow.name}
        stepName={currentStep ? compactStepLabel(currentStep.human_readable_description) : undefined}
        onWorkflowChanged={onConversationChanged}
      />
    )}
    </div>
    </div>
    <ToolPaneDialog
      activeTool={activeTool}
      isCompactTool={isCompactTool}
      setOpenTool={setOpenTool}
      wf={wf}
      onWorkflowUpdated={onWorkflowUpdated}
      currentStep={currentStep}
      skillId={skillId}
      version={version}
    />
    <UnsavedChangeGuard save={() => stepEditorRef.current?.submitIfDirty() ?? Promise.resolve(true)} />
    </TooltipProvider>
  )
}
