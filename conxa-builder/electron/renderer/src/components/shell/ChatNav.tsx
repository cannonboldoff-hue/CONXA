import { NavLink, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AppWindow, CalendarClock, MessageSquare, Pin, Play, Plus } from 'lucide-react'
import { chatList, type ChatRow } from '@/api/conversationApi'
import { ChatMenu } from '@/components/shell/ChatMenu'
import { cn } from '@/lib/utils'
import { FOCUS, NavItem, REST, ROW, SELECTED } from '@/components/shell/navStyles'

/** The Chat tab: run workflows in plain words, see what is scheduled, pick an earlier chat. */
export function ChatNav({ rail }: { rail: boolean }) {
  const { pathname } = useLocation()
  const chatsQ = useQuery({ queryKey: ['chats'], queryFn: () => chatList(false), retry: false })
  const chats = chatsQ.data?.chats ?? []
  const pinned = chats.filter((c) => c.pinned)
  const rest = chats.filter((c) => !c.pinned)

  return (
    <>
      <nav className="space-y-0.5 px-2" aria-label="Chat">
        <NavItem to="/chat" icon={Plus} label="New chat" rail={rail} exact />
        <NavItem to="/my-workflows" icon={Play} label="My workflows" rail={rail} />
        <NavItem to="/my-applications" icon={AppWindow} label="My applications" rail={rail} />
        <NavItem to="/schedule" icon={CalendarClock} label="Schedule" rail={rail} />
      </nav>
      <div className="mt-3 min-h-0 flex-1 space-y-4 overflow-y-auto px-2 pb-3">
        {!rail && pinned.length > 0 && <ChatList label="Pinned" chats={pinned} pathname={pathname} />}
        {!rail && (
          <ChatList label="Chats" chats={rest} pathname={pathname} empty={pinned.length === 0 ? 'Your chats appear here.' : undefined} />
        )}
      </div>
    </>
  )
}

function ChatList({ label, chats, pathname, empty }: { label: string; chats: ChatRow[]; pathname: string; empty?: string }) {
  return (
    <section aria-label={label}>
      <h2 className="px-2.5 pb-1 text-sm font-medium text-[#8e8e8e]">{label}</h2>
      {chats.length === 0 && empty && <p className="px-2.5 text-sm text-[#8e8e8e]">{empty}</p>}
      <ul className="space-y-0.5">
        {chats.map((c) => (
          <li key={c.id} className="group/chat relative">
            <NavLink to={`/chat/${c.id}`} className={cn(ROW, FOCUS, 'pr-8', pathname === `/chat/${c.id}` ? SELECTED : REST)}>
              {c.pinned ? <Pin className="size-3.5 shrink-0" /> : <MessageSquare className="size-3.5 shrink-0" />}
              <span className="truncate">{c.title}</span>
            </NavLink>
            <ChatMenu
              chatId={c.id}
              title={c.title}
              pinned={Boolean(c.pinned)}
              className="absolute right-1 top-1.5 opacity-0 focus-visible:opacity-100 group-hover/chat:opacity-100"
            />
          </li>
        ))}
      </ul>
    </section>
  )
}
