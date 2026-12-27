'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { SignUp, useClerk, useSignIn, useUser } from '@clerk/nextjs'
import { Button } from '@/components/ui/button'
import { OpenInStudioButton } from '@/components/OpenInStudioButton'
import { clerkAppearance } from '@/lib/clerkAppearance'

/** The `#ticket=…` of an emailed link; `org` is there only for an admin. */
function readLink() {
  const p = new URLSearchParams(window.location.hash.slice(1))
  const ticket = p.get('ticket')
  return ticket ? { ticket, user: p.get('u'), org: p.get('org') } : null
}

export function Welcome() {
  const router = useRouter()
  const { setActive, signOut } = useClerk()
  const { signIn } = useSignIn()
  const { isLoaded, user } = useUser()
  // undefined until read in the browser; null when there is no emailed link.
  const [link, setLink] = useState<ReturnType<typeof readLink> | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const started = useRef(false)

  useEffect(() => setLink(readLink()), [])

  useEffect(() => {
    if (!link || !isLoaded || started.current) return
    started.current = true
    void (async () => {
      if (user && user.id !== link.user) {
        // Someone else is signed in here. The redirect is to this same address, so the page does not reload:
        // the effect runs again once they are out.
        started.current = false
        await signOut({ redirectUrl: window.location.href })
        return
      }
      if (!user) {
        const { error } = await signIn.ticket({ ticket: link.ticket })
        if (error || signIn.status !== 'complete') return setFailed(true)
        await signIn.finalize()
      }
      window.history.replaceState(null, '', window.location.pathname)
      if (link.org) {
        await setActive({ organization: link.org })
        router.replace('/dashboard')
      } else setLink(null)
    })()
  }, [link, isLoaded, user, signIn, signOut, setActive, router])

  const card = 'max-w-md rounded-xl border border-white/10 bg-white/[0.03] p-6 text-sm text-zinc-300'
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#0a0c0f] px-4 py-8">
      {failed ? (
        <div className={card}>
          <h1 className="text-lg font-semibold text-white">This link has been used or has expired</h1>
          <p className="pt-3">Sign in with your email, or ask your admin to send a new link.</p>
          <p className="pt-3"><Link className="underline" href="/sign-in">Sign in</Link></p>
        </div>
      ) : link || link === undefined || !isLoaded ? (
        <p role="status" className="text-sm text-zinc-400">Signing you in…</p>
      ) : user ? (
        <div className={card}>
          <h1 className="text-lg font-semibold text-white">You&rsquo;re set up</h1>
          <p className="pt-3">Open Conxa and sign in with this email. The workflows your admin shared with you appear on their own.</p>
          <div className="mt-6 flex flex-col gap-2 sm:flex-row">
            <OpenInStudioButton primary label="Open Conxa" className="min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8" />
            <Button variant="outline" className="min-h-11 sm:min-h-8" asChild><Link href="/download">Download Conxa</Link></Button>
          </div>
        </div>
      ) : (
        <SignUp appearance={clerkAppearance} routing="hash" forceRedirectUrl="/welcome" />
      )}
    </main>
  )
}
