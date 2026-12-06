// Guided first-run tour (BUILD-79): the demos as plain data. No imports, so it is unit-testable.
// Every word shown is everyday language: no selectors, ids or internal names.

export type DemoId = 'onboarding' | 'support' | 'billing' | 'leave'

/** How a step is finished. */
export type Advance =
  | { click: string } // the person clicks the element with this tour id
  | { appear: string } // an enabled element with this tour id shows up
  | { button: string } // the note shows a button with this label

export type TourStep = {
  id: string
  text: string
  /** Tour ids that stay clickable while locked. */
  target?: string[]
  /** Dim and block everything except `target`. Free-roam steps (recording, answering) are not locked. */
  lock: boolean
  /** The target is a card that can be minutes away (the recording is saved, watched and compiled first). Show no
   * note, and never the "can't load" one, until it is there. */
  patient?: boolean
  advance: Advance
  /** A note drawn inside the sign-in browser (practice website only). */
  browserHint?: { text: string; target?: string }
}

export type Demo = {
  id: DemoId
  title: string
  blurb: string
  workflowName: string
  /** Where recording starts, on the practice site. */
  startPath: string
  /** What to do while recording, in plain words. */
  recordSteps: string[]
  /** The answers to give to the questions that follow, in plain words. Set only for a demo whose questions are fixed
   * (it has stored answers), so everyone ends up with the same workflow. */
  answerHint?: string
  /** The only options of a question that can be clicked during this demo (everything else is greyed out, tick boxes
   * are fixed), so every run ends with the same workflow. Compared by words, ignoring case and curly quotes. */
  answers?: string[]
}

/** True when `label` is one of the demo's allowed answers. */
export const isAllowedAnswer = (answers: string[], label: string) => {
  const norm = (t: string) => t.replace(/[’‘]/g, "'").trim().toLowerCase()
  return answers.some((a) => norm(a) === norm(label))
}

export const DEMOS: Demo[] = [
  {
    id: 'onboarding',
    title: 'Welcome a new customer',
    blurb: 'Add the customer, open a deal, build a quote, send it and mark the deal won.',
    workflowName: 'Onboard a new customer',
    startPath: '/practice/crm/contacts/new',
    recordSteps: [
      'Fill in the contact and save it',
      'Open a deal for them',
      'Add two items to the quote',
      'Send the quote, then mark the deal Won',
    ],
    answerHint: 'For the question about sending the quote, pick “Send without asking”. For which plans go in, pick “Always these two plans”. Then for the two approval questions pick “No, just do it”, for “Which of these are different every time?” leave all the boxes ticked, for a missing item pick “Stop and show an error”, and for “How can we tell it worked?” leave the ticked boxes as they are. Press the arrow each time.',
    answers: ['Send without asking', 'Always these two plans', 'No, just do it', 'Stop and show an error'],
  },
  {
    id: 'support',
    title: 'Handle a support request',
    blurb: 'Pick the oldest open ticket, look up the customer, set it up, reply and close it.',
    workflowName: 'Handle the oldest support ticket',
    startPath: '/practice/helpdesk/inbox',
    recordSteps: [
      'Sort so the oldest open ticket is first, then open it',
      'Look up the customer',
      'Set the priority and topic, and pick who handles it',
      'Add a ready-made reply and send it, then close the ticket',
    ],
    answerHint: 'If you are asked about closing the request, pick “Close without checking”. If you are asked whether someone must say yes first, pick “No, just do it”. For which request, pick “Always this one”. Leave the ticked boxes as they are and press the arrow.',
    answers: ['Always this one', 'Close without checking', 'No, just do it'],
  },
  {
    id: 'billing',
    title: 'Monthly report and invoice',
    blurb: 'Filter last month’s orders, download the report and invoice the unpaid ones.',
    workflowName: 'Monthly report and invoice',
    startPath: '/practice/billing/orders',
    recordSteps: [
      'Show one month of orders and download the report',
      'Tick the unpaid orders and start an invoice',
      'Add the discount code and send it for approval',
    ],
    answerHint: 'If you are asked which orders go on the invoice, pick “Always these two orders”. For the approval question pick “Send without checking” or “No, just do it”. For the two lists with boxes, leave the ticked boxes as they are and press the arrow.',
    answers: ['Always these two orders', 'Send without checking', 'No, just do it'],
  },
  {
    id: 'leave',
    title: 'Ask for time off',
    blurb: 'Request leave, check the balance and approve it as the manager.',
    workflowName: 'Request and approve leave',
    startPath: '/practice/people/leave/new',
    recordSteps: [
      'Fill in the dates and type of leave',
      'Check the leave balance page',
      'Send the request',
      'Switch to the manager view and approve it',
    ],
    answerHint: 'Pick “Approve without checking”, then “Stop and report it”, then “Always this one”. If you are asked about approval or the row, pick “No, just do it” and “Yes, that’s the row”. For the two lists with boxes, leave the ticked boxes as they are and press the arrow.',
    answers: ['Approve without checking', 'Stop and report it', 'Always this one', 'No, just do it', 'Yes, that’s the row'],
  },
]

export const getDemo = (id: DemoId | null): Demo | undefined => DEMOS.find((d) => d.id === id)

/** The shared opening (group, sign-in) followed by the chosen demo's record, questions and test path. */
export function stepsFor(demo: Demo): TourStep[] {
  return [
    { id: 'new-workflow', lock: true, target: ['new-workflow'], advance: { click: 'new-workflow' },
      text: 'Conxa made a practice group for you. Now teach Conxa something: click New workflow.' },
    { id: 'start-recording', lock: true, target: ['nw-create'], advance: { click: 'nw-create' },
      text: 'Everything is filled in for you. Click Start recording.' },
    { id: 'sign-in', lock: true, patient: true, target: ['signin-region', 'auth-done'], advance: { appear: 'finish-recording' },
      browserHint: { text: 'Sign in with your Conxa account here.' },
      text: 'Sign in in the browser on the right. When you are in, click Done signing in.' },
    // Locked to the recording card (left column) so the note never sits under the native browser view.
    // The blue notes inside the browser (practice site) say what to click next; other clicks there do nothing.
    { id: 'record', lock: true, patient: true, target: ['finish-recording'], advance: { click: 'finish-recording' },
      text: 'Follow the blue notes in the browser on the right. When they say you are done, click Finish and save.' },
    { id: 'questions', lock: true, patient: true, target: ['clarify-question'], advance: { appear: 'test-it' },
      text: `Conxa has a few questions about what you did. ${demo.answerHint ?? 'Pick the answer that matches what you did, one by one.'}` },
    { id: 'open-test', lock: true, target: ['test-it'], advance: { appear: 'test-run' },
      text: 'All your answers are in. Click Test it to get Conxa ready to run it.' },
    { id: 'test', lock: true, target: ['test-run'], advance: { click: 'test-run' },
      text: 'Everything is answered. Click Run test to watch Conxa do it by itself.' },
    // The test can take a while: the card is not there until it has passed.
    { id: 'tested', lock: true, patient: true, target: ['approve'], advance: { click: 'approve' },
      text: 'It worked. Click Approve to say this workflow is ready.' },
    { id: 'done', lock: false, advance: { button: 'Finish tour' },
      text: 'Approved. In real life your admin releases approved workflows to your groups. You can replay a demo any time in Settings → About.' },
  ]
}
