import type { ComponentProps } from 'react'
import type { WorkflowResponse } from '@/types/workflow'
import { WorkflowPlanPanel } from '@/components/WorkflowPlanPanel'
import { DiagnosticsPanel } from '@/components/DiagnosticsPanel'
import { SuggestionsInlinePanel } from '@/components/SuggestionsPanel'
import { ParameterizationInlinePanel } from '@/components/ParameterizationDrawer'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ScrollArea } from '@/components/ui/scroll-area'
import { InfoHint } from '@/components/ui/info-hint'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { cn } from '@/lib/utils'
import { type LucideIcon } from 'lucide-react'
import type { HelpEntry } from '@/lib/editorHelp'

export type ToolPaneKey = 'suggestions' | 'variables' | 'workflowPlan' | 'diagnostics'

export type ToolPane = {
  key: ToolPaneKey
  label: string
  icon: LucideIcon
  iconClass: string
  help: HelpEntry
  controls: string
  count?: number | string
}

/** The pop-up behind each tool button: suggestions, input variables, workflow plan, diagnostics. */
export function ToolPaneDialog({
  activeTool,
  isCompactTool,
  setOpenTool,
  wf,
  onWorkflowUpdated,
  currentStep,
  skillId,
  version,
}: {
  activeTool: ToolPane | null
  isCompactTool: boolean
  setOpenTool: (key: ToolPaneKey | null) => void
  wf: WorkflowResponse
  onWorkflowUpdated: (wf: WorkflowResponse) => void
  currentStep: ComponentProps<typeof DiagnosticsPanel>['currentStep']
  skillId: string
  version: number
}) {
  return (
    <Dialog
      open={activeTool !== null}
      onOpenChange={(open) => {
        if (!open) setOpenTool(null)
      }}
    >
      <DialogContent
        className={cn(
          // sm:max-w-none is required: the base DialogContent sets sm:max-w-sm (384px),
          // and an unprefixed max-w-none does NOT override a sm:-prefixed class (different
          // tailwind-merge scope), so without this every tool dialog was silently clamped
          // to 384px and its content overflowed/clipped instead of using the width below.
          'anim-pop flex max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none',
          activeTool?.key === 'suggestions'
            ? 'h-[min(85vh,880px)] w-[min(1100px,94vw)]'
            : // Variables / Workflow plan / Diagnostics: the step-editor-redesign 760px
              // modal, sized to its content up to a cap instead of a fixed height.
              'max-h-[min(780px,88vh)] w-[min(760px,94vw)]',
        )}
        id={activeTool?.controls}
      >
        {activeTool && (
          <>
            <DialogHeader className="flex-col gap-3 border-b border-white/8 pt-6 pb-5 pl-7 pr-12">
              <div className="flex items-start gap-3.5">
                <span className="bg-brand/14 text-brand flex size-[34px] shrink-0 items-center justify-center rounded-[9px]">
                  <activeTool.icon className="size-[17px]" />
                </span>
                <div className="min-w-0 flex-1 pt-0.5">
                  <DialogTitle className="flex items-center gap-2 text-base leading-none font-semibold">
                    <span className="truncate">{activeTool.label}</span>
                    {activeTool.count !== undefined && (
                      <Badge variant="outline" className="shrink-0 border-brand/40 text-[0.65rem] text-brand">
                        {activeTool.count}
                      </Badge>
                    )}
                  </DialogTitle>
                  <DialogDescription className="mt-1.5 max-w-2xl text-sm leading-normal">{activeTool.help.summary}</DialogDescription>
                </div>
                <InfoHint {...activeTool.help} side="bottom" align="end" triggerLabel={`About ${activeTool.label}`} />
              </div>
            </DialogHeader>
            {activeTool.key === 'variables' ? (
              // Own bounded flex layout (not the shared ScrollArea below): its footer sits
              // below an internal, properly height-constrained scroll region instead of
              // scrolling out of view at the end of an unbounded content column.
              <ParameterizationInlinePanel workflow={wf} onSaved={onWorkflowUpdated} onClose={() => setOpenTool(null)} />
            ) : (
              <>
              {!isCompactTool ? (
              <ScrollArea className="min-h-0 flex-1">
                <div className="p-5">
                  {activeTool.key === 'suggestions' && <SuggestionsInlinePanel suggestions={wf.suggestions} />}
                </div>
              </ScrollArea>
              ) : (
                <>
                  {/* Auto-height dialog (max-h only): a plain overflow div scrolls here, whereas
                      ScrollArea's size-full viewport never gets a definite height and would clip. */}
                  <div className="min-h-0 flex-1 overflow-y-auto px-7 py-6">
                    {activeTool.key === 'workflowPlan' ? (
                      <WorkflowPlanPanel workflow={wf} />
                    ) : (
                      <DiagnosticsPanel workflow={wf} currentStep={currentStep} skillId={skillId} version={version} />
                    )}
                  </div>
                  <div className="flex shrink-0 justify-end border-t border-white/8 px-7 py-4">
                    <Button type="button" variant="outline" onClick={() => setOpenTool(null)}>
                      Close
                    </Button>
                  </div>
                </>
              )}
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
