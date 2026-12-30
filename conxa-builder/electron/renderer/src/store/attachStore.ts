import { create } from 'zustand'

/** `folder`: the attached folder, so picking files afterwards takes it out. */
type Attached = { files: string[]; folder: string }
const NONE: Attached = { files: [], folder: '' }

/** Files attached in each chat's message box and not sent yet. Outside the box, which is drawn anew for every chat, so
 *  leaving and coming back does not lose them. In memory only. */
export const useAttachStore = create<{ chats: Record<string, Attached> }>(() => ({ chats: {} }))

export const selectAttached = (threadId: string) => (s: { chats: Record<string, Attached> }) => s.chats[threadId] ?? NONE

export const setAttached = (threadId: string, files: string[], folder = '') =>
  useAttachStore.setState((s) => ({ chats: { ...s.chats, [threadId]: { files, folder } } }))

/** Files a message could not use go back in its own chat's box, whichever chat is open now. Anything attached while waiting stays. */
export function putBack(threadId: string, files: string[], folder = '') {
  const have = selectAttached(threadId)(useAttachStore.getState())
  setAttached(threadId, [...new Set([...files, ...have.files])], folder || have.folder)
}
