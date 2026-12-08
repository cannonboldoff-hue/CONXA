import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useMutation, useQuery } from '@tanstack/react-query'
import { cmd } from '@/lib/ipc'
import { Button } from '@/components/ui/button'

type Info = { group: string; apps: string[] }
type Result = { signed_in: boolean; message: string; apps: { app: string; status: string }[] }

const label: Record<string, string> = { signed_in: 'done', waiting: 'not signed in yet', closed: 'not signed in', failed: 'could not open' }

/**
 * Added to a group: sign in to each app its workflows use, once. Every app opens in its own tab in the browser
 * panel; Conxa closes each tab when it sees the sign-in worked. Reached from the bell.
 */
export function GroupSignInPage() {
  const { workspaceId = '', skill = '' } = useParams()
  const navigate = useNavigate()
  const args = { workspace_id: workspaceId, skill }
  const info = useQuery({ queryKey: ['group-sign-in', workspaceId, skill], queryFn: () => cmd<Info>('group_sign_in_info', args), retry: false })
  const [result, setResult] = useState<Result | null>(null)
  const signIn = useMutation({ mutationFn: () => cmd<Result>('group_sign_in', args), onSuccess: setResult })

  const apps = info.data?.apps ?? []
  const statusOf = (name: string) => result?.apps.find((a) => a.app === name)?.status
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[36rem] space-y-4 px-4 py-8">
        {info.isError ? (
          <p className="text-sm text-status-error">✕ That group is not on this computer yet.</p>
        ) : (
          <>
            <p className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-raised)] px-4 py-3 text-[0.9375rem] leading-[1.65]">
              {info.data ? `${info.data.group || 'This group'} uses ${apps.join(', ')}. Please sign in to each one. A tab opens for each app; sign in on any of them, in any order.` : 'Loading…'}
            </p>
            <ul className="space-y-1.5" aria-label="Apps">
              {apps.map((a) => (
                <li key={a} className="flex items-center justify-between rounded-md border border-[var(--border-subtle)] px-3 py-2 text-sm">
                  <span>{a}</span>
                  <span className="text-xs text-[var(--text-meta)]">{result?.signed_in ? 'done' : label[statusOf(a) ?? ''] ?? ''}</span>
                </li>
              ))}
            </ul>
            {result?.signed_in ? (
              <>
                <p className="text-sm">You're all set. The workflows of this group can run on this computer.</p>
                <Button variant="brand" onClick={() => navigate('/my-workflows')}>Go to my workflows</Button>
              </>
            ) : (
              <>
                {result && <p className="text-sm text-[var(--text-secondary)]">{result.message || 'Some apps are not signed in yet.'}</p>}
                <Button variant="brand" disabled={!info.data || signIn.isPending} onClick={() => signIn.mutate()}>
                  {signIn.isPending ? 'Waiting for you to sign in…' : result ? 'Open again' : 'Sign in now'}
                </Button>
              </>
            )}
            {signIn.isError && <p className="text-sm text-status-error">✕ {(signIn.error as Error).message}</p>}
          </>
        )}
      </div>
    </div>
  )
}
