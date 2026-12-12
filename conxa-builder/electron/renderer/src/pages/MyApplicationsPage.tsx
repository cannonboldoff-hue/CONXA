import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { cmd } from '@/lib/ipc'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { APPS_KEY, appKey, checkApplications, markSignedIn, useApplicationsStore, type AppState, type Data, type Row, type App } from '@/store/applicationsStore'

const WORDS: Record<AppState, { text: string; tone: string }> = {
  signed_in: { text: 'Signed in', tone: 'text-status-ok' },
  unconfirmed: { text: 'Could not confirm the sign-in. Check again, or sign in', tone: 'text-status-warn' },
  expired: { text: 'Sign in again', tone: 'text-status-warn' },
  missing: { text: 'Not signed in', tone: 'text-status-error' },
  unknown: { text: 'Not checked', tone: 'text-[#8e8e8e]' },
}

/** The apps your workflows work in. Check tries the saved sign-in on the real site, one app or a whole group; Sign in opens the browser. */
export function MyApplicationsPage() {
  const qc = useQueryClient()
  // Opening the page only lists the apps; Check is what asks the engine, and Conxa checks every app once when it starts.
  const q = useQuery({ queryKey: APPS_KEY, queryFn: () => cmd<Data>('my_applications', {}), retry: false, staleTime: Infinity })
  const checking = useApplicationsStore((s) => s.checking)
  const failed = useApplicationsStore((s) => s.failed)
  // Opens the browser panel on this app's sign-in page; the sign-in is saved when it works.
  const signIn = useMutation({
    mutationFn: ({ row, app }: { row: Row; app: App }) => cmd<{ signed_in: boolean; confirmed?: boolean; message: string }>('group_sign_in', { workspace_id: row.workspace_id, skill: row.skill, app_id: app.id }),
    // A sign-in the engine already proved needs no second check; one it could not prove is tried again on the site. A busy or
    // cancelled one must not look like a Check click.
    onSuccess: (d, t) => { if (d.confirmed) markSignedIn(qc, t.row, t.app); else if (d.signed_in) void checkApplications(qc, t.row, t.app) },
  })
  const groups = q.data?.groups ?? []
  const signing = (row: Row, app: App) => signIn.isPending && signIn.variables?.app.id === app.id && signIn.variables.row === row
  return (
    <div className="mx-auto h-full w-full max-w-2xl space-y-4 overflow-y-auto p-6">
      <PageHeader title="My applications" />
      {signIn.data && !signIn.data.signed_in && signIn.data.message && (
        <p className="text-sm text-[#8e8e8e]">{signIn.data.message}</p>
      )}
      {q.isError ? (
        <p role="alert" className="text-sm text-amber-400">Your applications could not be listed.</p>
      ) : q.isPending ? (
        <div className="h-12 animate-pulse rounded-[8px] bg-white/[0.05]" aria-hidden />
      ) : !groups.length ? (
        <p className="text-sm text-[#8e8e8e]">None of your workflows needs a sign-in yet.</p>
      ) : (
        groups.map((g) => {
          const busyApps = g.apps.filter((a) => checking.has(appKey(g, a)))
          return (
            <section key={`${g.workspace_id}:${g.group_id}`} className="space-y-2" aria-label={g.group || 'Applications'}>
              <div className="flex items-center justify-between gap-2 pr-4">
                <h2 className="text-sm font-medium text-[#e8e6e3]">{g.group || 'Applications'}</h2>
                <Button variant="outline" size="sm" aria-label={`Check all in ${g.group || 'Applications'}`} disabled={busyApps.length === g.apps.length}
                  onClick={() => void checkApplications(qc, g)}>
                  {busyApps.length > 0 && <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />}
                  Check all
                </Button>
              </div>
              <ul className="divide-y divide-white/[0.06] rounded-[10px] border border-white/[0.08]">
                {g.apps.map((a) => {
                  const on = checking.has(appKey(g, a))
                  return (
                    <li key={a.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                      <div className="min-w-0">
                        <span className="block truncate text-[#e8e6e3]">{a.name}</span>
                        <span className={WORDS[a.state].tone}>{on ? 'Checking the site…' : WORDS[a.state].text}</span>
                        {a.checked_at && <span className="block text-xs text-[#8e8e8e]">Last checked {new Date(a.checked_at * 1000).toLocaleString()}</span>}
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <Button variant="outline" size="sm" aria-label={`Check ${a.name}`} disabled={on} onClick={() => void checkApplications(qc, g, a)}>
                          {on && <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />}
                          {on ? 'Checking' : 'Check'}
                        </Button>
                        <Button variant="outline" size="sm" aria-label={`Sign in to ${a.name}`} disabled={signIn.isPending} onClick={() => signIn.mutate({ row: g, app: a })}>
                          {signing(g, a) ? 'Waiting for you…' : 'Sign in'}
                        </Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })
      )}
      {failed && <p role="alert" className="text-sm text-amber-400">The check could not be done. Try again.</p>}
    </div>
  )
}
