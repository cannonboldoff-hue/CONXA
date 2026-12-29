import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'

/** Mirrors handlers/status.py::derive_workflow_stage — the single source of
 * truth for a workflow's lifecycle stage, replacing the old status/last_test_status/
 * signed-off-inference vocabularies scattered across the renderer. */
export type WorkflowStage =
  | 'recording'
  | 'ready_to_compile'
  | 'queued'
  | 'compiling'
  | 'needs_review'
  | 'needs_test'
  | 'ready'
  | 'error'

const STAGE_LABEL: Record<WorkflowStage, string> = {
  recording: 'Recording…',
  ready_to_compile: 'Ready to compile',
  queued: 'Queued',
  compiling: 'Compiling…',
  needs_review: 'Needs review',
  needs_test: 'Needs test',
  ready: 'Ready',
  error: 'Error',
}

const STAGE_COLOR: Record<WorkflowStage, string> = {
  recording: 'border-white/10 bg-white/[0.04] text-zinc-400',
  ready_to_compile: 'border-amber-500/30 bg-amber-500/[0.08] text-amber-300',
  queued: 'border-sky-500/30 bg-sky-500/[0.08] text-sky-300',
  compiling: 'border-sky-500/30 bg-sky-500/[0.08] text-sky-300',
  needs_review: 'border-amber-500/30 bg-amber-500/[0.08] text-amber-300',
  needs_test: 'border-amber-500/30 bg-amber-500/[0.08] text-amber-300',
  ready: 'border-emerald-500/30 bg-emerald-500/[0.08] text-emerald-300',
  error: 'border-red-500/30 bg-red-500/[0.08] text-red-300',
}

export function WorkflowStageBadge({ stage }: { stage: WorkflowStage }) {
  return (
    <Badge variant="outline" className={cn('shrink-0 gap-1 text-[10px] font-medium', STAGE_COLOR[stage])}>
      {stage === 'compiling' && <Loader2 className="size-2.5 animate-spin" />}
      {STAGE_LABEL[stage]}
    </Badge>
  )
}
