'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createGroup, renameGroup } from '@/api/adminApi'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ApiError, errorMessage } from '@/lib/apiBase'

type Props = { open: boolean; onOpenChange: (o: boolean) => void } & (
  | { mode: 'create' }
  | { mode: 'rename'; groupId: string; currentName: string }
)

export function GroupNameDialog(props: Props) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      {props.open && <Body key={props.mode === 'rename' ? props.groupId : 'new'} {...props} />}
    </Dialog>
  )
}

function Body(props: Props) {
  const router = useRouter()
  const qc = useQueryClient()
  const rename = props.mode === 'rename'
  const [name, setName] = useState(rename ? props.currentName : '')
  const [err, setErr] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: () => (rename ? renameGroup(props.groupId, name.trim()) : createGroup(name.trim())),
    onSuccess: (g) => {
      for (const k of ['groups-summary', 'groups', 'workflows-summary']) qc.invalidateQueries({ queryKey: [k] })
      props.onOpenChange(false)
      if (!rename) router.push(`/workflows/${encodeURIComponent(g.group_id)}`)
    },
    onError: (e) => {
      const code = e instanceof ApiError ? e.code : undefined
      setErr(code === 'group_name_taken' ? 'A group with that name already exists.' : code === 'group_name_required' ? 'Please add a group name.' : errorMessage(e))
    },
  })
  const submit = () => {
    if (!name.trim()) return setErr('Please add a group name.')
    setErr(null)
    save.mutate()
  }
  return (
    <DialogContent className="max-w-md border-white/10 bg-[#0d0f12]">
      <DialogTitle className="text-base font-semibold text-zinc-50">{rename ? 'Rename group' : 'Create a group'}</DialogTitle>
      <DialogDescription className="text-sm text-zinc-400">
        {rename
          ? `Everyone in ${props.mode === 'rename' ? props.currentName : ''} keeps their access, and its workflows stay where they are. Conxa shows the new name at the next sync.`
          : 'Workflows go into a group, and you choose who can use each group.'}
      </DialogDescription>
      <form noValidate onSubmit={(e) => { e.preventDefault(); submit() }} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="group-name">Group name</Label>
          <Input id="group-name" autoFocus value={name} aria-invalid={!!err} aria-describedby={err ? 'group-name-e' : undefined} onChange={(e) => { setName(e.target.value); setErr(null) }} className="h-11 md:h-9" />
          {err && <p id="group-name-e" role="alert" className="text-xs text-red-300">{err}</p>}
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="ghost" className="min-h-11 sm:min-h-8" onClick={() => props.onOpenChange(false)}>Cancel</Button>
          <Button type="submit" disabled={save.isPending} className="min-h-11 bg-cyan-400 text-black hover:bg-cyan-300 sm:min-h-8">
            {save.isPending ? 'Saving…' : rename ? 'Rename group' : 'Create group'}
          </Button>
        </div>
      </form>
    </DialogContent>
  )
}
