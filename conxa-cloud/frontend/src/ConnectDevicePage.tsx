'use client'

import { useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { useMutation, useQuery } from '@tanstack/react-query'
import { approveDevice, fetchPendingDevice } from '@/api/accessApi'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { errorMessage } from '@/lib/apiBase'

/**
 * A computer asked to download someone's workflows. The person confirms it here, after
 * checking that the code matches what their computer shows: that check is what stops a
 * stranger's link from connecting their computer to your account.
 */
export function ConnectDevicePage() {
  const fromLink = useSearchParams().get('code') ?? ''
  const [typed, setTyped] = useState(fromLink)
  const [code, setCode] = useState(fromLink)
  const pendingQ = useQuery({
    queryKey: ['pending-device', code],
    queryFn: () => fetchPendingDevice(code.trim().toUpperCase()),
    enabled: Boolean(code),
    retry: false,
  })
  const approve = useMutation({ mutationFn: () => approveDevice(pendingQ.data!.user_code) })

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#0a0c0f] px-4 py-8">
      <div className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-white/10 bg-white/[0.03] p-6 text-sm text-zinc-300">
        <h1 className="text-lg font-semibold text-white">Connect a computer</h1>
        {approve.isSuccess ? (
          <p>Connected. Go back to your computer: your workflows appear there shortly. You can close this page.</p>
        ) : pendingQ.data ? (
          <>
            <p>
              Check that your computer shows this code. Only continue if you started this yourself a moment ago.
            </p>
            <p className="text-center text-2xl font-semibold tracking-widest text-white">{pendingQ.data.user_code}</p>
            <p className="text-xs text-zinc-500">Computer: {pendingQ.data.device_name || 'unnamed'}</p>
            <Button onClick={() => approve.mutate()} disabled={approve.isPending}>
              {approve.isPending ? 'Connecting…' : 'The code matches. Connect this computer'}
            </Button>
            {approve.isError && <p className="text-red-300">{errorMessage(approve.error)}</p>}
          </>
        ) : (
          <form
            className="flex flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              setCode(typed)
            }}
          >
            <label htmlFor="device-code">Code shown on your computer</label>
            <Input id="device-code" placeholder="ABCD-EFGH" value={typed} onChange={(e) => setTyped(e.target.value)} />
            <Button type="submit" disabled={!typed.trim()}>
              Continue
            </Button>
            {pendingQ.isError && <p className="text-red-300">{errorMessage(pendingQ.error)}</p>}
          </form>
        )}
      </div>
    </main>
  )
}
