import { useState } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Archive, MoreHorizontal, Pencil, Pin, PinOff } from 'lucide-react'
import { chatRename } from '@/api/conversationApi'
import { chatArchive, chatPin } from '@/api/conversationApi'
import { MenuItem } from '@/components/GroupAuthWizard'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

/** The "…" menu on a chat row: Pin, Rename, Archive. There is no delete; archived chats stay findable in Settings. */
export function ChatMenu({ chatId, title, pinned, className }: { chatId: string; title: string; pinned: boolean; className?: string }) {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [value, setValue] = useState('')
  const refresh = () => qc.invalidateQueries({ queryKey: ['chats'] })

  const pin = useMutation({ mutationFn: () => chatPin(chatId, !pinned), onSuccess: refresh, onError: (e) => toast.error((e as Error).message) })
  const rename = useMutation({
    mutationFn: () => chatRename(chatId, value.trim()),
    onSuccess: () => { setRenaming(false); void refresh() },
    onError: (e) => toast.error((e as Error).message),
  })
  const archive = useMutation({
    mutationFn: (archived: boolean) => chatArchive(chatId, archived),
    onSuccess: (_r, archived) => {
      void refresh()
      qc.invalidateQueries({ queryKey: ['chats-archived'] })
      if (!archived) return
      if (pathname === `/chat/${chatId}`) navigate('/chat')
      toast('Chat archived. Find it in Settings → Archived.', { action: { label: 'Undo', onClick: () => archive.mutate(false) } })
    },
    onError: (e) => toast.error((e as Error).message),
  })
  const canSave = !!value.trim() && value.trim() !== title && !rename.isPending

  return (
    <>
      <Popover open={menuOpen} onOpenChange={setMenuOpen}>
        <PopoverTrigger asChild>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={`Options for ${title}`}
            className={cn('text-[#8e8e8e] hover:text-[#e8e6e3] aria-expanded:opacity-100', className)}
          >
            <MoreHorizontal className="size-3.5" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-44 p-1">
          <MenuItem icon={pinned ? <PinOff /> : <Pin />} onSelect={() => { setMenuOpen(false); pin.mutate() }}>
            {pinned ? 'Unpin' : 'Pin'}
          </MenuItem>
          <MenuItem icon={<Pencil />} onSelect={() => { setMenuOpen(false); setValue(title); setRenaming(true) }}>
            Rename
          </MenuItem>
          <MenuItem icon={<Archive />} onSelect={() => { setMenuOpen(false); archive.mutate(true) }}>
            Archive
          </MenuItem>
        </PopoverContent>
      </Popover>

      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogContent className="border-white/10 bg-[#0d0f12] text-zinc-100">
          <DialogHeader><DialogTitle className="text-white">Rename chat</DialogTitle></DialogHeader>
          <form className="space-y-4 pt-2" onSubmit={(e) => { e.preventDefault(); if (canSave) rename.mutate() }}>
            <Input autoFocus aria-label="Chat name" value={value} onChange={(e) => setValue(e.target.value)} className="border-white/10 bg-white/5 text-zinc-100" />
            <Button type="submit" className="w-full" disabled={!canSave}>Save</Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
