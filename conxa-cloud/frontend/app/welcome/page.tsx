import { SignUp } from '@clerk/nextjs'
import { auth } from '@clerk/nextjs/server'
import Link from 'next/link'
import { clerkAppearance } from '@/lib/clerkAppearance'

export const metadata = { title: 'Welcome to Conxa', robots: { index: false } }

/** Where an invitation email lands: set a password, then be told what to do next. */
export default async function WelcomePage() {
  const { userId } = await auth()
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#0a0c0f] px-4 py-8">
      {userId ? (
        <div className="max-w-md rounded-xl border border-white/10 bg-white/[0.03] p-6 text-sm text-zinc-300">
          <h1 className="text-lg font-semibold text-white">You&rsquo;re set up</h1>
          <p className="pt-3">Open the app your admin asked you to use and sign in with this email and password:</p>
          <ul className="list-disc pl-5 pt-2">
            <li>Conxa Build Studio, to record and edit workflows.</li>
            <li>Conxa Execute, to run them.</li>
            <li>Claude or another AI agent: run your company&rsquo;s installer, then confirm the code it shows you.</li>
          </ul>
          <p className="pt-3">
            <Link className="underline" href="/docs">
              Help and downloads
            </Link>
          </p>
        </div>
      ) : (
        <SignUp appearance={clerkAppearance} routing="hash" forceRedirectUrl="/welcome" />
      )}
    </main>
  )
}
