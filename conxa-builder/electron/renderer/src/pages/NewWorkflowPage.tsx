import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { accessMe } from '@/api/accessApi'
import { cmd } from '@/lib/ipc'
import { createWorkflow, type Workflow } from '@/api/workflowsApi'
import { getGroupAuthStatus } from '@/api/groupsApi'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useShellData } from '@/hooks/useShellData'
import { useShellStore } from '@/store/shellStore'
import { tourActive, useTourStore } from '@/store/tourStore'
import { nextName } from '@/lib/tourScripts'
import { settledGroup } from '@/lib/newWorkflow'
import { ReportProblemButton } from '@/components/myWorkflows/ReportProblemButton'

/** Another workflow in this company with the same name? `available: null` means it could not be checked. */
const nameCheck = (name: string) =>
  cmd<{ available: boolean | null; reason?: string }>('workflow_name_check', { name })

/** Where a chat-started workflow begins: the person searches for the site, signs in and does the task (compile drops the search). */
const SEARCH_START = 'https://www.google.com/'

/**
 * New workflow, as a short chat: only who may run it, and not even that when there is one answer. Recording starts on the
 * search page and Conxa names the workflow once it is built. A waiting draft (a group page, a chat draft, a practice
 * demo) fills in the group, the start page and sometimes the name; the practice tour still types its name here.
 */
function NewWorkflowChat() {
  const navigate = useNavigate()
  const qc = useQueryClient()
  const { groups: allGroups, loading, failed } = useShellData()
  const meQuery = useQuery({ queryKey: ['access-me'], queryFn: accessMe, retry: false, staleTime: 60_000 })
  const me = meQuery.data
  const groups = me && !me.all_groups && me.build_group_ids ? allGroups.filter((g) => me.build_group_ids.includes(g.group.id)) : allGroups

  const setDraft = useShellStore((s) => s.setNewWorkflowDraft)
  const touring = useTourStore((s) => tourActive(s))
  const [draft] = useState(() => useShellStore.getState().newWorkflowDraft)
  const practice = touring ? draft : null
  const [name, setName] = useState(draft?.name ?? '')
  const [signInGroup, setSignInGroup] = useState('') // the group whose Google sign-in is missing
  // A draft fills this screen once. A practice keeps it until created, so coming back does not lose it.
  useEffect(() => { if (!touring) setDraft(null) }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const [sent, setSent] = useState('') // practice: the name the person sent, shown as their message
  const nameOk = name.trim().length > 0

  const create = useMutation({
    mutationFn: async (groupId: string) => {
      // Only the group's Google sign-in must be ready before a recording starts; any other app is signed in to inside
      // the recording. Unreadable status never blocks.
      setSignInGroup('')
      const auth = await getGroupAuthStatus(groupId).catch(() => null)
      if (auth && !auth.start_ready) { setSignInGroup(groupId); return null }
      // The practice's name is checked on Send. Any other draft's name is kept only if free; with none, the build names it.
      let named = name.trim()
      if (!practice && named && (await nameCheck(named).catch(() => ({ available: null }))).available === false) named = ''
      return createWorkflow({ name: named, target_url: draft?.starting_page || SEARCH_START, group_id: groupId })
    },
    onSuccess: (made) => {
      if (!made) return
      const { workflow } = made
      // Listed at once: with many workflows the reload takes seconds, and its page would say "not found" until then.
      qc.setQueryData<{ workflows: Workflow[] }>(['workflows'], (had) => had && { ...had, workflows: [...had.workflows, workflow] })
      qc.invalidateQueries({ queryKey: ['workflows'] })
      qc.invalidateQueries({ queryKey: ['groups'] })
      setDraft(null)
      navigate(`/w/${workflow.id}`, { state: { startRecording: true } })
    },
    // Someone took the practice's name a moment ago: take the next one.
    onError: (e) => {
      if (practice && (e as { code?: string }).code === 'name_taken') retryName(sent)
    },
  })

  // Practice only: send the name, check it is free (offline never blocks), then create in the practice group.
  const check = useMutation({
    mutationFn: async (n: string) => (await nameCheck(n).catch(() => ({ available: null }))).available,
    onSuccess: (available, n) => {
      if (available === false) { retryName(n); return }
      if (practice?.group_id) create.mutate(practice.group_id)
    },
  })
  // The practice locks the name box, so a taken name is never handed back: take the next number instead.
  const retryName = (taken: string) => {
    const next = nextName(taken)
    setName(next)
    setSent(next)
    check.mutate(next)
  }
  const send = () => {
    const n = name.trim()
    if (!n || check.isPending || create.isPending) return
    setSent(n)
    check.mutate(n)
  }
  const busy = check.isPending || create.isPending

  const groupsLoading = loading || meQuery.isLoading
  // A practice brings its own group, which is not in the list the company hands out.
  if (!practice && !groupsLoading && !failed && groups.length === 0) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <p className="max-w-sm text-center text-sm text-[var(--text-secondary)]">
          You can't build in any group yet. Your admin adds you to groups in the Conxa dashboard.
        </p>
      </div>
    )
  }
  const settled = settledGroup(groups, draft)

  const bubble = 'max-w-[28rem] rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-raised)] px-4 py-3 text-[0.9375rem] leading-[1.65]'
  const mine = 'ml-auto w-fit max-w-[28rem] rounded-[10px] bg-[var(--bg-raised)] px-4 py-3 text-[0.9375rem]'
  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-[36rem] space-y-4 px-4 py-8" aria-live="polite">
          {practice ? (
            <>
              <p className={bubble}>Hi! What should we call this workflow?</p>
              {sent && <p className={mine}>{sent}</p>}
            </>
          ) : groupsLoading ? (
            <p className={bubble}>Loading your groups…</p>
          ) : groups.length === 0 ? (
            <div className={bubble}>
              <p>Your groups could not be loaded.</p>
              <Button variant="outline" className="mt-2" onClick={() => void qc.invalidateQueries({ queryKey: ['groups'] })}>Try again</Button>
            </div>
          ) : settled ? (
            <>
              <p className={bubble}>Hi! Ready to show me a task?</p>
              <Button variant="brand" disabled={create.isPending} onClick={() => create.mutate(settled.group.id)}>
                {create.isPending ? 'Starting…' : 'Start recording'}
              </Button>
            </>
          ) : (
            <>
              <p className={bubble}>Who should be able to run this?</p>
              <div className="flex flex-wrap gap-2">
                {groups.map((g) => (
                  <Button key={g.group.id} variant="outline" disabled={create.isPending} onClick={() => create.mutate(g.group.id)}>{g.group.name}</Button>
                ))}
              </div>
            </>
          )}
          {signInGroup && (
            <div className={bubble}>
              <p>Sign in to Google in this group once, then come back and start your workflow.</p>
              <Button variant="outline" className="mt-2" onClick={() => { setDraft({ ...draft, name: name.trim(), group_id: signInGroup }); navigate(`/groups/${signInGroup}`, { state: { autoConnect: true } }) }}>Sign in</Button>
            </div>
          )}
          {create.isError && !(practice && (create.error as { code?: string }).code === 'name_taken') && <p className="text-sm text-status-error">✕ {(create.error as Error).message}</p>}
          <p className="text-xs text-[var(--text-meta)]">
            {practice ? 'After this, a browser opens on the practice company.' : <>
              After this, a browser opens on the search page. Search for your site, sign in, and do the task. Press Finish and save when you are done.
              {' '}{name.trim() ? `It will be called “${name.trim()}” if that name is free.` : 'Conxa names the workflow when it is built. You can change the name later.'}
            </>}
          </p>
          {!practice && <ReportProblemButton />}
        </div>
      </div>
      {practice && (
        <form className="mx-auto flex w-full max-w-[36rem] items-center gap-2 px-4 pb-6" onSubmit={(e) => { e.preventDefault(); send() }}>
          <Input
            autoFocus
            aria-label="Workflow name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Create invoice"
            disabled={busy}
          />
          <Button type="submit" variant="brand" aria-label="Send" data-tour="nw-send" disabled={!nameOk || busy}>{busy ? '…' : 'Send'}</Button>
        </form>
      )}
    </div>
  )
}

export function NewWorkflowPage() {
  const { key } = useLocation()   // pressing New workflow again starts with a fresh screen, not the last one's state (UX-50)
  return <NewWorkflowChat key={key} />
}
