import type { UseQueryResult } from '@tanstack/react-query'
import type { fetchSkillList } from '@/api/workflowApi'
import { type ChangeEvent } from 'react'
import { Link } from 'react-router-dom'
import { PageHeader } from '@/components/layout/PageHeader'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Skeleton } from '@/components/ui/skeleton'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { InfoHint } from '@/components/ui/info-hint'
import { fieldSelectClass } from '@/lib/fieldStyles'
import { editorHelp } from '@/lib/editorHelp'
import { cn } from '@/lib/utils'
import { AlertCircle, ChevronDown, Home, RefreshCw } from 'lucide-react'

type SkillList = Awaited<ReturnType<typeof fetchSkillList>>

const FLOW_STEPS = ['Record', 'Compile', 'Edit', 'Approve'] as const

/** Compact "how editing works" strip for newcomers on the landing screen. */
function FlowExplainer() {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-500">
      {FLOW_STEPS.map((step, i) => (
        <span key={step} className="flex items-center gap-1.5">
          <span
            className={cn(
              'rounded-md border px-1.5 py-0.5 font-medium',
              step === 'Edit'
                ? 'border-brand/40 bg-brand/10 text-brand'
                : 'border-white/10 bg-white/[0.03] text-zinc-400',
            )}
          >
            {step}
          </span>
          {i < FLOW_STEPS.length - 1 ? <span className="text-zinc-600">→</span> : null}
        </span>
      ))}
    </div>
  )
}

export function EditSkillLanding({
  skillsListQ,
  savedSkills,
  resumePick,
  setResumePick,
  manualSkillId,
  setManualSkillId,
  openSkillForEdit,
  flowStatus,
  diagnosticsOpen,
  setDiagnosticsOpen,
  metrics,
  refreshMetrics,
}: {
  skillsListQ: UseQueryResult<SkillList>
  savedSkills: SkillList['skills']
  resumePick: string
  setResumePick: (value: string) => void
  manualSkillId: string
  setManualSkillId: (value: string) => void
  openSkillForEdit: (id: string) => void
  flowStatus: string
  diagnosticsOpen: boolean
  setDiagnosticsOpen: (open: boolean) => void
  metrics: Record<string, unknown> | null
  refreshMetrics: () => void
}) {
  return (
    <div className="h-full overflow-y-auto">
      <PageHeader
        title="Edit Skill"
        description="After a recording is built, open it here. Your edits change that same workflow."
        actions={
          <>
            <Button variant="outline" size="sm" asChild className="border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]">
              <Link to="/chat">
                <Home className="size-3.5" />
                Home
              </Link>
            </Button>
          </>
        }
      />
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        <section className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
          <Card className="border-white/8 bg-white/[0.035] shadow-none">
            <CardHeader className="border-b border-white/8">
              <CardTitle className="flex items-center gap-2 text-white">
                Open a skill
                <InfoHint {...editorHelp.openSkill} side="bottom" align="start" />
              </CardTitle>
              <CardDescription className="text-zinc-500">
                Fine-tune a compiled workflow, then Approve to save it back to the same skill.
              </CardDescription>
              <FlowExplainer />
            </CardHeader>
            <CardContent className="space-y-6 pt-6">
              <fieldset className="space-y-4 rounded-xl border border-white/8 bg-black/20 p-4">
                <legend className="flex items-center gap-1.5 px-1.5 text-sm font-semibold text-zinc-200">
                  <span>Resume a skill</span>
                  <InfoHint {...editorHelp.resume} side="top" align="start" />
                </legend>
                <div className="grid gap-4 md:grid-cols-2">
                  <div className="grid gap-2">
                    <Label className="text-zinc-200" htmlFor="resume">
                      Saved skills
                    </Label>
                    <div className="relative">
                      <select
                        id="resume"
                        className={cn(
                          fieldSelectClass,
                          'h-10 appearance-none border-white/10 bg-black/30 pr-10 text-zinc-100 transition-colors hover:border-white/20 focus-visible:border-white/25',
                        )}
                        value={resumePick}
                        onChange={(e: ChangeEvent<HTMLSelectElement>) => {
                          setResumePick(e.target.value)
                          setManualSkillId('')
                        }}
                      >
                        <option value="" className="bg-zinc-950 text-zinc-200">
                          Choose a skill to resume...
                        </option>
                        {savedSkills.map((s) => (
                          <option key={s.skill_id} value={s.skill_id} className="bg-zinc-950 text-zinc-100">
                            {s.title} - v{s.version} - {s.step_count} steps
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-zinc-400" />
                    </div>
                    <p className="text-xs text-zinc-500">
                      {savedSkills.length > 0
                        ? `${savedSkills.length} saved skill${savedSkills.length === 1 ? '' : 's'} available`
                        : 'No saved skills yet. Enter a skill id manually to continue.'}
                    </p>
                  </div>
                  <div className="grid gap-2">
                    <Label className="text-zinc-200" htmlFor="manualId">
                      Or enter skill id
                    </Label>
                    <Input
                      id="manualId"
                      type="text"
                      placeholder="skill_abc123"
                      value={manualSkillId}
                      onChange={(e: ChangeEvent<HTMLInputElement>) => {
                        setManualSkillId(e.target.value)
                        setResumePick('')
                      }}
                      className="border-white/10 bg-black/20 text-zinc-100 placeholder:text-zinc-500"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="brand" onClick={() => openSkillForEdit(resumePick || manualSkillId)}>
                    Load and edit
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void skillsListQ.refetch()}
                    disabled={skillsListQ.isFetching}
                    className="gap-1.5 border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
                  >
                    <RefreshCw className={cn('size-3.5', skillsListQ.isFetching && 'animate-spin')} />
                    Refresh list
                  </Button>
                </div>
                {skillsListQ.isError ? (
                  <div
                    className="flex items-start gap-2.5 rounded-lg border border-red-500/20 bg-red-500/[0.06] px-3 py-2.5"
                    role="alert"
                  >
                    <AlertCircle className="mt-0.5 size-4 shrink-0 text-red-400" />
                    <p className="text-sm text-red-300">{(skillsListQ.error as Error).message}</p>
                  </div>
                ) : null}
              </fieldset>

              <p className="text-sm text-zinc-500" role="status" aria-live="polite">
                {flowStatus}
              </p>
            </CardContent>
          </Card>

          <Card className="border-white/8 bg-white/[0.035] shadow-none">
            <CardHeader className="border-b border-white/8">
              <CardTitle className="flex items-center gap-2 text-white">
                Diagnostics
                <Badge variant="outline" className="border-white/10 text-[0.6rem] font-normal uppercase tracking-wide text-zinc-500">
                  Technical
                </Badge>
                <InfoHint {...editorHelp.diagnostics} side="bottom" align="end" className="ml-auto" />
              </CardTitle>
              <CardDescription className="text-zinc-500">
                Optional behind-the-scenes signals. You don't need these to edit — they help when reporting an issue.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 pt-6">
              <Collapsible open={diagnosticsOpen} onOpenChange={setDiagnosticsOpen}>
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-2 rounded-lg border border-white/8 bg-black/20 px-3 py-2 text-sm text-zinc-300 outline-none transition-colors hover:bg-white/[0.05] focus-visible:ring-2 focus-visible:ring-brand-ring"
                  >
                    <span>{diagnosticsOpen ? 'Hide raw metrics' : 'Show raw metrics'}</span>
                    <ChevronDown className={cn('size-4 text-zinc-500 transition-transform duration-200', diagnosticsOpen && 'rotate-180')} />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <ScrollArea className="mt-3 h-64 rounded-lg border border-white/8 bg-black/20 p-3">
                    <pre className="font-mono text-xs leading-6 break-words whitespace-pre-wrap text-zinc-400">
                      {JSON.stringify(metrics ?? { info: 'Click "Refresh metrics"' }, null, 2)}
                    </pre>
                  </ScrollArea>
                </CollapsibleContent>
              </Collapsible>
              <Button
                type="button"
                variant="outline"
                onClick={refreshMetrics}
                className="w-full gap-1.5 border-white/10 bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]"
              >
                <RefreshCw className="size-3.5" />
                Refresh metrics
              </Button>
            </CardContent>
          </Card>
        </section>
      </div>
    </div>
  )
}

export function EditorLoading() {
  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title="Edit Skill" description="Preparing the workflow editor and loading steps." />
      <div className="flex flex-1 flex-col gap-4 px-4 py-4 md:px-6">
        <div className="bg-muted/15 border-border/60 max-w-2xl rounded-lg border p-4 shadow-sm">
          <Skeleton className="mb-2 h-4 w-32" />
          <Skeleton className="h-3 w-full max-w-md" />
        </div>
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:min-h-0 md:grid-cols-3">
          <Skeleton className="h-full min-h-[220px] rounded-lg md:min-h-0" />
          <Skeleton className="h-full min-h-[220px] rounded-lg md:min-h-0" />
          <Skeleton className="h-full min-h-[220px] rounded-lg md:min-h-0" />
        </div>
      </div>
    </div>
  )
}

export function EditorLoadError({ error, fromPath }: { error: unknown; fromPath: string | null }) {
  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title="Edit Skill" description="The skill could not be opened." />
      <main className="flex flex-1 items-center justify-center p-6">
        <Card className="max-w-md border-red-500/20 bg-red-500/5 shadow-none">
          <CardHeader>
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-red-500/20 bg-red-500/10 text-red-300">
                <AlertCircle className="size-5" />
              </div>
              <div className="min-w-0 space-y-1">
                <CardTitle className="text-base text-white">Failed to load skill</CardTitle>
                <CardDescription className="break-words text-red-200">{(error as Error).message}</CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <Button variant="default" asChild className="bg-white text-black hover:bg-zinc-200">
              <Link to={fromPath ?? '/edit'}>
                {fromPath ? 'Back to Workflow' : 'Back to choose skill'}
              </Link>
            </Button>
          </CardContent>
        </Card>
      </main>
    </div>
  )
}

export function EditorNoData({ fromPath }: { fromPath: string | null }) {
  return (
    <div className="h-full overflow-y-auto">
      <PageHeader title="Edit Skill" description="The editor did not receive workflow data." />
      <main className="flex flex-1 items-center justify-center p-6">
        <Card className="max-w-md border-white/10 bg-white/[0.04] shadow-none">
          <CardHeader>
            <CardTitle className="text-base text-white">No workflow data</CardTitle>
            <CardDescription className="text-zinc-400">
              The compiled skill opened, but Conxa did not receive a workflow payload. Go back to the
              workflow and open the compiled skill again.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="default" asChild className="bg-white text-black hover:bg-zinc-200">
              <Link to={fromPath ?? '/chat'}>{fromPath ? 'Back to Workflow' : 'Back to chat'}</Link>
            </Button>
          </CardContent>
        </Card>
      </main>
    </div>
  )
}
