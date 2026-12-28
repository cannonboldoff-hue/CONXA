import type { ComponentType } from 'react'
import { RecordingCard, SignInCard, SignInCheckCard } from '@/components/conversation/cards/FlowCards'
import { ClarifyQuestionCard, CompileCard, ForkVariantCard, WorkflowSummaryCard } from '@/components/conversation/cards/CompileClarifyCards'
import { AutofixCard } from '@/components/conversation/cards/AutofixCard'
import { TestInputsCard } from '@/components/conversation/cards/TestInputsCard'
import { TestRunCard } from '@/components/conversation/cards/TestRunCard'
import { ActionLinkCard, ConfirmActionCard } from '@/components/conversation/cards/ActionCards'
import { GuidedList } from '@/components/conversation/guided/GuidedList'
import { GuidedSchedule } from '@/components/conversation/guided/GuidedSchedule'
import {
  DraftWorkflowCard,
  ErrorCard,
  PendingChangeCard,
  UnknownCard,
  WatchingVideoCard,
  type CardProps,
} from '@/components/conversation/cards/ChangeAndDraftCards'

/** Card types the conversation can render. Later phases register their cards here
 *  (recording, compile progress, Clarify questions, test run, failure, passed). */
export const CARD_REGISTRY: Record<string, ComponentType<CardProps>> = {
  pending_change: PendingChangeCard,
  draft_workflow: DraftWorkflowCard,
  error: ErrorCard,
  sign_in: SignInCard,
  sign_in_check: SignInCheckCard,
  recording: RecordingCard,
  record_plan: () => null,   // retired card: old threads still hold one
  compile: CompileCard,
  clarify_question: ClarifyQuestionCard,
  fork_variant: ForkVariantCard,
  workflow_summary: WorkflowSummaryCard,
  test_inputs: TestInputsCard,
  test_run: TestRunCard,
  autofix: AutofixCard,
  confirm_action: ConfirmActionCard,
  action_link: ActionLinkCard,
  watching_video: WatchingVideoCard,
  guided_schedule: GuidedSchedule,
  guided_list: GuidedList,
}

export function cardComponent(cardType: string | undefined): ComponentType<CardProps> {
  return (cardType && CARD_REGISTRY[cardType]) || UnknownCard
}
