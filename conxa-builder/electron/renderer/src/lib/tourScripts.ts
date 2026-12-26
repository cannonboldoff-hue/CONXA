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
    answers: ['Send without checking', 'Always these two plans', 'No, just do it', 'Stop and show an error', 'Yes, only that row', 'Add both plans'],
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
    answers: ['Always this one', 'Close without checking', 'No, just do it', 'Every time', 'Stop after one request'],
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
    answers: ['Always these two orders', 'Send without checking', 'No, just do it', 'Download the report too'],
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
    answers: ['Approve without checking', 'Stop and report it', 'Always this one', 'No, just do it', 'Yes, that’s the row', 'No, stop after sending'],
  },
]

export const getDemo = (id: DemoId | null): Demo | undefined => DEMOS.find((d) => d.id === id)

/** The shared opening (name, sign-in) followed by the chosen demo's record, questions and test path. */
export function stepsFor(_demo: Demo): TourStep[] {
  return [
    { id: 'name', lock: true, target: ['nw-send'], advance: { click: 'nw-send' },
      text: 'Conxa made a practice group and filled in a name for you. Press Send.' },
    { id: 'sign-in', lock: true, patient: true, target: ['signin-region', 'auth-done'], advance: { appear: 'recording-card' },
      browserHint: { text: 'Sign in with your Conxa account here.' },
      text: 'Sign in to the practice company in the browser on the right.' },
    // Locked to the recording card (left column) so the note never sits under the native browser view.
    // The blue notes inside the browser (practice site) say what to click next; other clicks there do nothing.
    { id: 'record', lock: true, patient: true, target: ['finish-recording'], advance: { click: 'finish-recording' },
      text: 'Follow the blue notes in the browser. When they say you are done, click Finish and save.' },
    { id: 'questions', lock: true, patient: true, target: ['clarify-question'], advance: { appear: 'test-it' },
      text: 'A few questions. Click the answer that is lit. If the boxes are already ticked, just press the arrow.' },
    { id: 'open-test', lock: true, target: ['test-it'], advance: { appear: 'test-run' },
      text: 'All answered. Click Test it.' },
    { id: 'test', lock: true, target: ['test-run'], advance: { click: 'test-run' },
      text: 'Click Run test and watch Conxa do it by itself.' },
    // The test can take a while: the card is not there until it has passed.
    { id: 'tested', lock: true, patient: true, target: ['approve'], advance: { click: 'approve' },
      text: 'It worked. Click Approve to say this workflow is ready.' },
    { id: 'done', lock: false, advance: { button: 'Finish tour' },
      text: 'Approved. In real life your admin releases approved workflows to your groups. You can replay a demo any time in Settings → About.' },
  ]
}

/** Which welcome a computer shows once: the builder's ("is this your first time?"), the three run cards, or none.
 * `usedBefore` = this computer ran Conxa before the welcome was introduced; those people are not interrupted. */
export function welcomeFor(
  allowed: readonly string[],
  s: { mode: 'beginner' | 'experienced' | null; introSeen: boolean; usedBefore: boolean },
): 'build' | 'run' | null {
  if (s.usedBefore || s.introSeen || s.mode !== null) return null
  if (allowed.includes('builder')) return 'build'
  return allowed.includes('chat') ? 'run' : null
}
