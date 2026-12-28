import { flowInvestigate, flowAutofixStop, flowTestPrepare } from '@/api/conversationApi'
import { Button } from '@/components/ui/button'
import { CardShell } from '@/components/conversation/parts'
import { useOpenEdit } from '@/components/conversation/cards/CompileClarifyCards'
import type { CardProps } from '@/components/conversation/cards/ChangeAndDraftCards'
import { workflowIdOf, useAction } from './testCardShared'

/** Finds why a test failed and says so; the proposed fix is its own change card, and only Apply on it changes anything. */
export function AutofixCard({ threadId, item }: CardProps) {
  const wf = workflowIdOf(threadId)
  const { busy, run } = useAction(threadId)
  const openEdit = useOpenEdit(threadId)
  const state = String(item.state)
  const retry = (
    <Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => flowInvestigate(wf))}>Try again</Button>
  )
  const editByHand = openEdit && <Button variant="outline" size="sm" title="Opens Human Edit" onClick={openEdit}>Edit the steps myself</Button>

  if (state === 'running') {
    return (
      <CardShell
        glyph="run"
        title="Finding why the test failed"
        meta={item.phase ? String(item.phase) : undefined}
        footer={<Button variant="outline" size="sm" disabled={busy} onClick={() => run(() => flowAutofixStop(wf))}>Stop</Button>}
      >
        Nothing is changed until you say so.
      </CardShell>
    )
  }
  if (state === 'done') {
    return <CardShell glyph="ok" title="Found the cause">The proposed fix is below. Press Apply to make it and test again, or tell me how you’d fix it instead.</CardShell>
  }
  if (state === 'no_fix') {
    return (
      <CardShell glyph="warn" title="No fix I’m sure about" footer={<>{retry}{editByHand}</>}>
        {item.cause ? <p className="mb-1 text-[var(--text-primary)]">{String(item.cause)}</p> : null}
        Tell me in the chat how you’d like it fixed, and I’ll turn that into a change for you to approve.
      </CardShell>
    )
  }
  if (state === 'needs_answer') {
    // The test stopped on purpose at something it was never told how to handle. The cause is already known, so there
    // is no "try again" here: the person tells Conxa in the chat, or fixes it by hand.
    // A stop because the name is already there asks nothing: another value is what is needed (T-UX-45).
    const refused = item.by_hand === false // the app rejected the value: another value is the usual answer
    const taken = /already (exists|taken|in use|belongs)/i.test(String(item.reason ?? ''))
    return (
      <CardShell glyph="warn" title={taken ? 'Stopped: that is already taken' : refused ? 'Stopped: the app rejected that value' : 'This needs your answer'}
        footer={taken || refused ? <><Button variant="brand" size="sm" disabled={busy} onClick={() => run(() => flowTestPrepare(wf))}>Test with another value</Button>{editByHand}</> : editByHand}>
        {item.reason ? String(item.reason) : 'Tell me in the chat how this should be handled.'}
      </CardShell>
    )
  }
  if (state === 'interrupted') {
    return <CardShell glyph="warn" title="Looking for the cause was interrupted" meta="Studio was closed or restarted" footer={retry}>Nothing was changed.</CardShell>
  }
  if (state === 'passed') {
    // Saved before fixes needed your approval: the old loop made changes by itself.
    return <CardShell glyph="ok" title={`Test passed on attempt ${String(item.attempts ?? '')}`}>Approving is still up to you.</CardShell>
  }
  return (
    <CardShell glyph="none" title={state === 'failed' ? 'Couldn’t look into it' : 'Stopped'} footer={<>{retry}{editByHand}</>}>
      {item.reason ? <p className="text-[var(--text-primary)]">{String(item.reason)}</p> : <p>Nothing was changed.</p>}
    </CardShell>
  )
}
