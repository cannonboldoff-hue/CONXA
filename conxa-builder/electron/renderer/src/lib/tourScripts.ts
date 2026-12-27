// Guided first-run tour (BUILD-79): the demos as plain data. No imports, so it is unit-testable.
// Every word shown is everyday language: no selectors, ids or internal names.

export type DemoId = 'onboarding' | 'support' | 'billing' | 'leave'
/** A practice demo, or the guide for people who only use Chat. */
export type GuideId = DemoId | 'chat'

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
  /** Tour id that means the step will never finish (the test failed): say so at once and offer to leave. */
  failed?: string
  advance: Advance
  /** Page to open when this step starts. */
  path?: string
  /** The first line of the closing pop-up. */
  detail?: string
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
    answers: ['Always O-1002 and O-1003', 'Send without checking', 'No, just do it', 'Download the report too'],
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

/** The same name with the next number: "Report" then "Report 2" then "Report 3". */
export const nextName = (name: string) => {
  const m = / (\d+)$/.exec(name)
  return m ? `${name.slice(0, m.index)} ${Number(m[1]) + 1}` : `${name} 2`
}

export const getDemo = (id: GuideId | null): Demo | undefined => DEMOS.find((d) => d.id === id)

/** What the practice Chat plays: the request typed for the person, the details Conxa "filled in", and what the pretend
 * browser then does. The details are new ones, not the recorded ones, to show the same job done for a different case. */
export type ChatScene = { ask: string; name: string; app: string; fields: [string, string][]; presses: string[]; result: string }

const SCENES: Record<GuideId, ChatScene> = {
  onboarding: { ask: 'Add Sam Patel from Globex and send them a quote', name: 'Onboard a new customer', app: 'Customers',
    fields: [['Full name', 'Sam Patel'], ['Email', 'sam@example.com'], ['Company', 'Globex Ltd'], ['Product', 'Team plan']],
    presses: ['Save customer', 'Open a deal', 'Send quote'], result: 'Quote sent to sam@example.com' },
  support: { ask: 'Answer the oldest support request', name: 'Handle the oldest support ticket', app: 'Help desk',
    fields: [['Priority', 'Low'], ['Topic', 'Account'], ['Handled by', 'Omar Haddad'], ['Reply', 'Fixed, please check']],
    presses: ['Send reply', 'Close request'], result: 'Request closed' },
  billing: { ask: 'Do the monthly report and invoice', name: 'Monthly report and invoice', app: 'Billing',
    fields: [['Orders', 'O-1002, O-1003']],
    presses: ['Download report', 'Create invoice', 'Send for approval'], result: 'Invoice sent for approval' },
  leave: { ask: 'Ask for leave on 14 and 15 December', name: 'Ask for time off', app: 'People',
    fields: [['Type of leave', 'Annual'], ['First day', '14 December 2026'], ['Last day', '15 December 2026']],
    presses: ['Send request', 'Approve'], result: 'Leave approved' },
  chat: { ask: 'Download last month’s report', name: 'Download last month’s report', app: 'Reports',
    fields: [['Month', 'November 2026']], presses: ['Open reports', 'Download'], result: 'Report saved on your computer' },
}

export const chatScene = (id: GuideId | null) => SCENES[id ?? 'chat']

const PAUSE = 6   // ticks the pointer rests after typing a box
const PRESS = 18  // ticks a button press takes

/** Where the pretend browser is after ``tick`` ticks: which box or button the pointer is on, and how much of each box is
 * typed. Boxes are filled first, one letter a tick, then the buttons are pressed one by one. */
export function sceneAt({ fields, presses }: ChatScene, tick: number) {
  let left = tick
  const typed = fields.map(() => 0)
  for (let i = 0; i < fields.length; i++) {
    const length = fields[i][1].length
    typed[i] = Math.min(length, left)
    if (left < length + PAUSE) return { typed, active: i, pressed: 0, done: false }
    left -= length + PAUSE
  }
  const pressed = Math.min(presses.length, Math.floor(left / PRESS))
  const done = pressed === presses.length
  return { typed, active: fields.length + Math.min(pressed, presses.length - 1), pressed, done }
}

/** Asking in Chat. Practice only: the reply is written by code and nothing runs (see components/tour/PracticeChat). */
const chatSteps = (first: string): TourStep[] => [
  { id: 'chat-send', path: '/chat', lock: true, target: ['chat-send'], advance: { click: 'chat-send' }, text: first },
  { id: 'chat-run', lock: true, target: ['chat-card'], advance: { click: 'chat-run' },
    text: 'Conxa filled in the details. Check them. Nothing starts until you press Run now.' },
  { id: 'chat-watch', lock: true, target: ['chat-card', 'chat-browser'], advance: { button: 'Next' },
    text: 'Watch Conxa do the job in the browser. Press Next when it says Done.' },
]

export const guideSteps = (id: GuideId | null): TourStep[] => {
  if (id === 'chat') {
    return [
      ...chatSteps('This is Chat. Ask in plain words. We are typing one for you: then press Send.'),
      { id: 'done', lock: false, advance: { button: 'Finish tour' },
        detail: 'You asked, pressed Run now and saw the result. This was only practice, so nothing really ran.',
        text: 'Your real workflows appear once your admin shares them. Replay this in Settings → About.' },
    ]
  }
  const demo = getDemo(id)
  return demo ? stepsFor(demo) : []
}

/** True once a guide has reached Chat: the Chat tab then shows the practice chat instead of the real one. */
export const inPracticeChat = (id: GuideId | null, step: number) => {
  const from = guideSteps(id).findIndex((s) => s.id === 'chat-send')
  return from >= 0 && step >= from
}

/** The shared opening (name, sign-in) followed by the chosen demo's record, questions, test and Chat path. */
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
      text: 'A few questions. Click the answer that is lit, then press the arrow. If it is a list of boxes, leave them as they are and press the arrow.' },
    { id: 'open-test', lock: true, target: ['test-it'], advance: { appear: 'test-run' },
      text: 'All answered. Click Test it.' },
    { id: 'test', lock: true, target: ['test-run'], advance: { click: 'test-run' },
      text: 'Click Run test and watch Conxa do it by itself.' },
    // The test can take a while: the card is not there until it has passed.
    { id: 'tested', lock: true, patient: true, target: ['approve'], failed: 'test-failed', advance: { click: 'approve' },
      text: 'It worked. Click Approve to say this workflow is ready.' },
    { id: 'to-chat', lock: true, target: ['tab-chat'], advance: { click: 'tab-chat' },
      text: 'Approved. You can also run it just by asking. Click Chat.' },
    ...chatSteps('Ask in plain words. We are typing it for you: then press Send.'),
    { id: 'done', lock: false, advance: { button: 'Finish tour' },
      detail: 'You taught Conxa a job, tested it, approved it and asked for it in Chat. This was only practice, so nothing was sent to anyone.',
      text: 'In real life your admin releases approved workflows to your groups. Replay a demo in Settings → About.' },
  ]
}

/** Which welcome a computer shows until it is answered: the builder's ("would you like a tour?"), the three run cards,
 * or none. Having run an older Conxa does not count: after an update the person is asked too. */
export function welcomeFor(
  allowed: readonly string[],
  s: { mode: 'beginner' | 'experienced' | null; introSeen: boolean },
): 'build' | 'run' | null {
  if (s.introSeen || s.mode !== null) return null
  if (allowed.includes('builder')) return 'build'
  return allowed.includes('chat') ? 'run' : null
}
