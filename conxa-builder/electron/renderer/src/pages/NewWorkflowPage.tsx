import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { accessMe } from '@/api/accessApi'
import { cmd } from '@/lib/ipc'
import { createWorkflow } from '@/api/workflowsApi'
import { getGroupAuthStatus } from '@/api/groupsApi'
import { AlertDialog, AlertDialogAction, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useShellData } from '@/hooks/useShellData'
import { useShellStore } from '@/store/shellStore'
import { useBrowserStore } from '@/store/browserStore'
import { tourActive, useTourStore } from '@/store/tourStore'
import { cn } from '@/lib/utils'

/** http(s) with a non-empty host; local pages (localhost, 127.0.0.1) are fine. */
function isWebUrl(s: string): boolean {
  try {
    const u = new URL(s)
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '' && !/\s/.test(s)
  } catch {
    return false
  }
}

/** Another workflow in this company with the same name? `available: null` means it could not be checked. */
const nameCheck = (name: string) =>
  cmd<{ available: boolean | null; reason?: string }>('workflow_name_check', { name })

/**
 * New workflow: name, group, start address. A workflow belongs to exactly one group the person may
 * build in. "Start recording" creates the workflow and opens its conversation.
 */
export function NewWorkflowPage() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { groups: allGroups, loading, failed } = useShellData()
  const me = useQuery({ queryKey: ['access-me'], queryFn: accessMe, retry: false, staleTime: 60_000 }).data
  // Only the groups the person may build in (the server says which; an admin may build in all).
  const groups = me && !me.all_groups && me.build_group_ids ? allGroups.filter((g) => me.build_group_ids.includes(g.group.id)) : allGroups
  const draft = useShellStore((s) => s.newWorkflowDraft)
  const setDraft = useShellStore((s) => s.setNewWorkflowDraft)

  const [name, setName] = useState(draft?.name ?? '')
  const [url, setUrl] = useState(draft?.starting_page ?? '')
  const [groupId, setGroupId] = useState('')
  const [tried, setTried] = useState(false)
  const [signInFirst, setSignInFirst] = useState(false)

  useEffect(() => {
    if (groupId) return
    const byDraft = draft?.group_id ? groups.find((g) => g.group.id === draft.group_id)
      : draft?.group ? groups.find((g) => g.group.name === draft.group) : undefined
    if (byDraft) setGroupId(byDraft.group.id)
    else if (groups[0]) setGroupId(groups[0].group.id)
  }, [groups, groupId, draft])

  const nameOk = name.trim().length > 0
  const urlOk = isWebUrl(url.trim())
  const groupOk = Boolean(groupId)

  // Studio's own browser panel is open for recording (Electron could open its debugging port).
  const inPanel = useBrowserStore((s) => s.available)

  // Is the name free? Asked 400 ms after typing stops; offline never blocks.
  const [debounced, setDebounced] = useState('')
  useEffect(() => {
    const t = setTimeout(() => setDebounced(name.trim()), 400)
    return () => clearTimeout(t)
  }, [name])
  const checkQ = useQuery({
    queryKey: ['workflow-name-check', debounced],
    queryFn: () => nameCheck(debounced),
    enabled: debounced.length > 0,
    retry: false,
    staleTime: 10_000,
  })
  const checking = nameOk && (debounced !== name.trim() || checkQ.isFetching)
  const takenOnCheck = nameOk && !checking && checkQ.data?.available === false
  const cantCheck = nameOk && !checking && (checkQ.isError || checkQ.data?.available === null)

  const create = useMutation({
    mutationFn: async () => {
      // Every app of the group (Google first) must be signed in before a recording starts. Unreadable status never blocks.
      const auth = tourActive(useTourStore.getState()) ? null : await getGroupAuthStatus(groupId).catch(() => null)   // the practice tour has its own demo sign-in
      if (auth && !auth.ready) return null
      return createWorkflow({ name: name.trim(), target_url: url.trim(), group_id: groupId })
    },
    onSuccess: (made) => {
      if (!made) { setSignInFirst(true); return }
      const { workflow } = made
      qc.invalidateQueries({ queryKey: ['workflows'] })
      qc.invalidateQueries({ queryKey: ['groups'] })
      setDraft(null)
      navigate(`/w/${workflow.id}`, { state: { startRecording: true } })
    },
  })

  const taken = takenOnCheck || (create.error as { code?: string } | null)?.code === 'name_taken'
  const submit = () => (nameOk && urlOk && groupOk ? (!checking && !taken && create.mutate()) : setTried(true))
  const err = 'mt-1 text-xs text-status-error'

  // Only when both lists answered — a failed read means "unknown", not "no groups".
  if (!loading && !failed && groups.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <p className="max-w-sm text-center text-sm text-[var(--text-secondary)]">
          You can't build in any group yet. Your admin adds you to groups in the Conxa dashboard.
        </p>
      </div>
    )
  }

  return (
    <>
      <AlertDialog open={signInFirst} onOpenChange={setSignInFirst}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>First sign in in the group</AlertDialogTitle>
            <AlertDialogDescription>
              Conxa records with the same sign-ins it will use to run. Sign in to Google and to each app of this group once, then come back and start your workflow.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => navigate(`/groups/${groupId}`, { state: { autoConnect: true } })}>OK</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <div className="h-full overflow-y-auto">
        <form className="mx-auto max-w-[36rem] space-y-6 px-4 py-8" onSubmit={(e) => { e.preventDefault(); submit() }}>
          <p className="text-[0.9375rem] leading-[1.65] text-[var(--text-secondary)]">
            Tell Conxa what you’re about to teach it. You’ll record the task right after this — no technical setup.
          </p>

          <div>
            <Label htmlFor="nw-name">Name</Label>
            <Input
              id="nw-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Create invoice"
              aria-invalid={(tried && !nameOk) || taken}
              aria-describedby="nw-name-status"
              disabled={create.isPending}
              className={cn('mt-1.5', taken && 'border-[var(--status-warn)]')}
            />
            <div id="nw-name-status" aria-live="polite">
              {tried && !nameOk && <p className={err}>✕ Give it a name people will recognise in the list.</p>}
              {checking && <p className="mt-1 text-xs text-[var(--text-meta)]">Checking the name…</p>}
              {taken && <p className="mt-1 text-xs text-status-warn">▲ A workflow called this already exists. Pick another name.</p>}
              {cantCheck && <p className="mt-1 text-xs text-[var(--text-meta)]">Can't check the name offline</p>}
            </div>
          </div>

          <div>
            <Label htmlFor="nw-group">Group</Label>
            <Select value={groupId} onValueChange={setGroupId} disabled={create.isPending}>
              <SelectTrigger id="nw-group" aria-label="Group" className="mt-1.5 w-full">
                <SelectValue placeholder="Choose a group" />
              </SelectTrigger>
              <SelectContent>
                {groups.map((g) => <SelectItem key={g.group.id} value={g.group.id}>{g.group.name}</SelectItem>)}
              </SelectContent>
            </Select>
            {tried && !groupOk && <p className={err}>✕ Choose a group.</p>}
          </div>

          <div>
            <Label htmlFor="nw-url">Start address</Label>
            <Input id="nw-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://billing.example.com/invoices/new" aria-invalid={tried && !urlOk} disabled={create.isPending} className="mt-1.5 font-mono text-sm" />
            {tried && !urlOk && <p className={err}>✕ Enter the full address of the page where the task starts, like https://billing.example.com/invoices/new</p>}
          </div>

          {inPanel && (
            <section aria-label="What happens next" className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-raised)] p-4">
              <h3 className="text-xs font-medium text-[var(--text-meta)]">What happens next</h3>
              <ol className="mt-2 space-y-1.5 text-sm text-[var(--text-secondary)]">
                <li><span className="mr-2 tabular-nums text-[var(--text-meta)]">·</span>A browser opens on the right, inside Conxa, on your start address, and recording starts.</li>
                <li><span className="mr-2 tabular-nums text-[var(--text-meta)]">·</span>Do the task as you normally would. Each action shows up in the conversation as it’s captured.</li>
                <li><span className="mr-2 tabular-nums text-[var(--text-meta)]">·</span>Press Finish and save when you’re done.</li>
              </ol>
            </section>
          )}

          {create.isError && <p className="text-sm text-status-error">✕ {(create.error as Error).message}</p>}

          <div className="flex items-center gap-2">
            <Button type="submit" variant="brand" data-tour="nw-create" disabled={create.isPending || checking || taken}>{create.isPending ? 'Creating…' : 'Start recording'}</Button>
            <Button type="button" variant="ghost" disabled={create.isPending} onClick={() => { setDraft(null); navigate(-1) }}>Cancel</Button>
          </div>
        </form>
      </div>
    </>
  )
}
