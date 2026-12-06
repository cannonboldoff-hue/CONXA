import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertDialog, AlertDialogAction, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'

export type SignInNeeded = { workflowId: string; groupId: string; apps: { name: string; login_url: string }[] }
export const SIGN_IN_NEEDED = 'conxa:sign-in-needed'

/** After a recording that signed in to an app the group lacks: say so before anything else happens, then open the group page with that app filled in. */
export function SignInNeededDialog() {
  const navigate = useNavigate()
  const [need, setNeed] = useState<SignInNeeded | null>(null)
  useEffect(() => {
    const on = (e: Event) => setNeed((e as CustomEvent<SignInNeeded>).detail)
    window.addEventListener(SIGN_IN_NEEDED, on)
    return () => window.removeEventListener(SIGN_IN_NEEDED, on)
  }, [])
  const app = need?.apps[0]
  return (
    <AlertDialog open={!!need} onOpenChange={(o) => !o && setNeed(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Please sign in inside the group</AlertDialogTitle>
          <AlertDialogDescription>
            You signed in to {need?.apps.map((a) => a.name).join(', ')} while recording. Add it to the group and sign in there once, so every run can use it. Your workflow is saved and carries on right after.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogAction
            onClick={() => {
              if (!need || !app) return
              navigate(`/groups/${need.groupId}`, { state: { addApp: { name: app.name, url: app.login_url }, continueWorkflow: need.workflowId } })
              setNeed(null)
            }}
          >
            OK
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
