'use client'

import Link from 'next/link'
import { useClerk } from '@clerk/nextjs'
import { Info } from 'lucide-react'
import { Button } from '@/components/ui/button'

export default function EmployeeEmailPage() {
  const { signOut } = useClerk()
  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#0a0c0f] px-4">
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#0d0f12] p-8">
        <Info className="size-6 text-zinc-400" aria-hidden />
        <h1 className="mt-4 text-lg font-semibold text-zinc-50">This email is already used as a Conxa employee.</h1>
        <p className="mt-2 text-sm text-zinc-300">The cloud dashboard is only for company admins. To sign in here, please use a different email address.</p>
        <div className="mt-6 flex flex-col gap-2 sm:flex-row">
          <Button className="min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8" onClick={() => signOut({ redirectUrl: '/sign-in' })}>Use a different email</Button>
          <Button variant="outline" className="min-h-11 sm:min-h-8" asChild><Link href="/download">Go to Conxa download</Link></Button>
        </div>
      </div>
    </main>
  )
}
