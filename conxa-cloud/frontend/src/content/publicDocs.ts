import { SUPPORT_EMAIL } from '@/lib/contact'

export type PublicDocCategoryId = 'product' | 'trust' | 'legal' | 'billing' | 'support'

export type PublicDocBlock =
  | {
      type: 'paragraphs'
      items: readonly string[]
    }
  | {
      type: 'bullets' | 'numbered'
      items: readonly string[]
    }
  | {
      type: 'callout'
      title: string
      body: string
    }
  | {
      type: 'table'
      columns: readonly string[]
      rows: readonly (readonly string[])[]
    }
  | {
      type: 'links'
      items: readonly {
        label: string
        href: string
        description: string
      }[]
    }

export type PublicDocSection = {
  id: string
  title: string
  intro?: string
  blocks: readonly PublicDocBlock[]
}

export type PublicDocPage = {
  slug: string
  category: PublicDocCategoryId
  title: string
  eyebrow: string
  description: string
  lastUpdated: string
  readingTime: string
  summary: readonly string[]
  sections: readonly PublicDocSection[]
  relatedSlugs?: readonly string[]
  references?: readonly {
    label: string
    href: string
  }[]
}

export type PublicDocCategory = {
  id: PublicDocCategoryId
  title: string
  description: string
  slugs: readonly string[]
}

export { SUPPORT_EMAIL }
export const SUPPORT_PHONE_DISPLAY =
  process.env.NEXT_PUBLIC_SALES_PHONE_DISPLAY ?? '+91 9970257247'
export const SUPPORT_PHONE_TEL =
  process.env.NEXT_PUBLIC_SALES_PHONE_TEL ?? SUPPORT_PHONE_DISPLAY.replace(/[^\d+]/g, '')

export const PUBLIC_DOCS_LAST_MODIFIED = '2026-12-06'
const LAST_UPDATED = 'June 11, 2026'
const UPDATED = 'December 6, 2026'

export const publicDocs = [
  {
    slug: 'platform',
    category: 'product',
    title: 'Platform Overview',
    eyebrow: 'Product docs',
    description:
      'How Conxa turns recorded software workflows into workflows your team runs on their own computers.',
    lastUpdated: UPDATED,
    readingTime: '7 min read',
    summary: [
      'Conxa is one app. Builders record a workflow once, Conxa compiles it, an admin approves it, and teammates sign in to Conxa and run it on their own computer.',
      'Conxa Cloud coordinates sign-in, approval, release, billing, team management and usage counts. It never records, compiles or runs a workflow.',
      'A run uses no AI by default. Whose AI does the building, and whose AI answers chat, is the workspace admin’s choice.',
    ],
    sections: [
      {
        id: 'what-conxa-does',
        title: 'What Conxa does',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Conxa turns a browser workflow a person performs into a precompiled workflow. A team member records it once, answers a few plain questions about it, tests it, and submits it. A workspace admin approves it and releases it to a group of people.',
              'Everyone in that group gets the workflow when they sign in to Conxa. They fill in a form or ask in chat, press Run, and the workflow runs in a browser on their own computer. Instead of asking an AI to rediscover a website on every run, Conxa runs a stable set of steps with the recorded element details, checks and recovery rules.',
            ],
          },
          {
            type: 'callout',
            title: 'Running stays on your computer',
            body: 'Conxa Cloud coordinates sign-in, approval, release, billing and usage counts. Running a workflow happens on the person’s own computer, and what the run reads from a page stays there.',
          },
        ],
      },
      {
        id: 'three-parts',
        title: 'The three parts',
        intro:
          'Conxa is deliberately split so each part has a narrow responsibility.',
        blocks: [
          {
            type: 'table',
            columns: ['Part', 'Who uses it', 'What it does'],
            rows: [
              [
                'Conxa app',
                'Everyone in the workspace',
                'One desktop app for Windows and Mac. People who build record, review, compile and test workflows. People who only run see their workflows, a Run button, chat, lists, schedules and history.',
              ],
              [
                'Conxa Cloud',
                'Workspace admins',
                'Manages sign-in, groups, approval and release, billing and teams, the audit trail, and usage counts. Proxies building AI calls when the workspace uses Conxa’s AI.',
              ],
              [
                'Conxa engine',
                'Runs inside the app',
                'Receives released workflows when a person signs in, opens a browser with Playwright, runs the steps, applies recovery rules, and reports counts and codes only.',
              ],
            ],
          },
          {
            type: 'paragraphs',
            items: [
              'This separation matters for privacy and reliability. Building can be improved with AI assistance, while runs and the credentials of the websites they use stay on the computer that runs them.',
            ],
          },
        ],
      },
      {
        id: 'data-flow',
        title: 'Typical data flow',
        blocks: [
          {
            type: 'numbered',
            items: [
              'A builder signs in to Conxa and starts a new workflow.',
              'The builder records the workflow in a controlled browser session and answers the questions Conxa asks.',
              'Conxa compiles the recording into a workflow on the builder’s computer. While it does, a copy of the recording video and details of the recorded pages go to the building AI the admin chose, which is Conxa’s AI unless the company set up its own.',
              'The builder tests the workflow and submits it. An admin approves it and releases it to a group.',
              'A teammate signs in to Conxa on their computer. Released workflows for their groups arrive automatically.',
              'The teammate runs the workflow. The run happens locally and reports only codes and counts back for the audit trail and usage.',
            ],
          },
        ],
      },
      {
        id: 'what-cloud-does-not-do',
        title: 'What the cloud does not do',
        blocks: [
          {
            type: 'bullets',
            items: [
              'It does not run customer workflows inside Conxa infrastructure.',
              'It does not need the target-website passwords of the people who run a workflow.',
              'It does not receive local browser session files.',
              'It does not receive what a run read or returned.',
            ],
          },
          {
            type: 'paragraphs',
            items: [
              'The cloud is a coordination layer. That boundary is a core product property, not an implementation detail.',
            ],
          },
        ],
      },
      {
        id: 'who-it-is-for',
        title: 'Who uses Conxa',
        blocks: [
          {
            type: 'bullets',
            items: [
              'Operations, finance and back-office teams that repeat the same steps in browser-based tools and want to teach them once by showing.',
              'Company IT and automation consultants that package workflows for non-technical colleagues.',
              'SaaS product teams that want customers to complete common product workflows without building a new integration.',
            ],
          },
        ],
      },
    ],
    relatedSlugs: ['build-studio', 'cloud', 'runtime', 'security'],
  },
  {
    slug: 'build-studio',
    category: 'product',
    title: 'Building In Conxa',
    eyebrow: 'Product docs',
    description:
      'How builders record, edit, compile, test and submit workflows in the Conxa app.',
    lastUpdated: UPDATED,
    readingTime: '9 min read',
    summary: [
      'Building is part of the Conxa app. It is where workflows are recorded, reviewed, compiled and tested.',
      'Recording, sign-in capture and compilation happen on the builder\u2019s computer.',
      'Compiling also sends a copy of the recording video and details of the recorded pages to the building AI the admin chose.',
      'Cloud services are contacted for sign-in, plan checks, submitting a workflow, billing, usage counts and, when the workspace uses Conxa\u2019s AI, building AI calls.',
    ],
    sections: [
      {
        id: 'authoring-loop',
        title: 'The authoring loop',
        blocks: [
          {
            type: 'numbered',
            items: [
              'Create a workflow with a name, target product, and starting URL.',
              'Record an authentication session when the workflow requires a signed-in target application.',
              'Record the workflow by performing the task once in the browser.',
              'Review captured steps, screenshots, inputs, and validation expectations.',
              'Compile the workflow with selectors, intent, assertions, and recovery metadata.',
              'Test the compiled workflow on the same computer, adjust if needed, then submit it for approval.',
            ],
          },
        ],
      },
      {
        id: 'recording',
        title: 'Recording workflow actions',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Conxa launches a controlled browser session and injects a capture bridge into pages and frames. The bridge records user actions such as clicks, typing, selection changes, navigation, uploads, scrolling, tabs, popups, and frame transitions.',
              'The recorder captures more than coordinates. It keeps element signals, surrounding context, URL information, iframe chain information, timestamps, and visual references where available. This gives the compiler enough context to produce a workflow that can cope with small interface changes.',
            ],
          },
          {
            type: 'callout',
            title: 'Auth capture is local',
            body: 'Target-site browser session files stay on the computer. They are never included in build output and are never uploaded when a workflow is submitted.',
          },
        ],
      },
      {
        id: 'human-edit',
        title: 'Review and Human Edit',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'After recording, builders can inspect the workflow step by step. Human Edit is intended for practical correction: rename steps, adjust inputs, confirm screenshots, tune validation expectations, remove noise, and repair selector or semantic interpretation errors before packaging.',
              'Deterministic edits are separate from AI-assisted repair. Teams can keep cleaning a workflow even when AI credits or monthly builds are used up, depending on the plan limits of the workspace.',
            ],
          },
        ],
      },
      {
        id: 'compile',
        title: 'Compilation',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Compilation turns recorded events into a structured workflow. The compiler normalizes actions, removes duplicate noise, enriches events with context, selects stable element identities, creates assertions, and builds a recovery policy for the runtime.',
              'When AI assistance is enabled, building prompts may include workflow context, selected element information, screenshots, or page signals needed to understand the workflow. The goal is to create execution metadata, not to run the task in the cloud. The workspace admin chooses whether this uses Conxa\u2019s AI or the company\u2019s own.',
              'A copy of the recording video, with password boxes blurred, is also sent to a video-analysis service unless the admin turned video off. The Privacy Policy explains what that copy contains.',
            ],
          },
        ],
      },
      {
        id: 'build-output',
        title: 'What building produces',
        blocks: [
          {
            type: 'table',
            columns: ['Output', 'Purpose', 'Sensitive data policy'],
            rows: [
              [
                'Workflow',
                'Data-only workflow the Conxa engine runs.',
                'Never contains browser credentials or Playwright storage state.',
              ],
              [
                'Submitted version',
                'A numbered version sent to Conxa Cloud for admin approval and release.',
                'Auth files are excluded from build output.',
              ],
            ],
          },
        ],
      },
    ],
    relatedSlugs: ['platform', 'cloud', 'runtime', 'billing', 'build-studio-guide'],
  },
  {
    slug: 'build-studio-guide',
    category: 'product',
    title: 'Building In Conxa: Step-By-Step Guide',
    eyebrow: 'Product docs',
    description:
      'A plain-language walkthrough of installing Conxa, recording an automation, reviewing it, and sending it to your team, plus troubleshooting and FAQ.',
    lastUpdated: UPDATED,
    readingTime: '11 min read',
    summary: [
      'Recording, compiling, reviewing, and publishing an automation is one continuous flow inside a single group page.',
      'Apps are connected once per group, not once per automation, and every recording starts already signed in.',
      'Submitting prepares a version; a separate, deliberate approval and release by an admin is what actually sends it to your team.',
    ],
    sections: [
      {
        id: 'what-it-does',
        title: 'What this guide covers',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'This is a practical, step-by-step companion to the building overview above. It walks through installing the app, recording a task, fixing anything that looks off, and getting it in front of your team, plus what to do when something goes wrong.',
              'It is written for anyone using Conxa day to day, not just engineers. Technical setup details are called out separately where they matter.',
            ],
          },
        ],
      },
      {
        id: 'install',
        title: 'Installing Conxa',
        blocks: [
          {
            type: 'numbered',
            items: [
              'Sign up at the Conxa dashboard and download Conxa for Windows or Mac.',
              'Open the download. The first launch downloads a few one-time dependencies, including a bundled browser engine, which can take a few minutes on a slow connection.',
              'Sign in when prompted. This opens your normal web browser to a secure sign-in page; Conxa picks up the result automatically once you finish there.',
            ],
          },
          {
            type: 'callout',
            title: 'On a locked-down network',
            body: 'If downloads stall, the setup screen shows the exact web addresses it is trying to reach. Give those to your IT team to allow through the firewall or proxy.',
          },
        ],
      },
      {
        id: 'connecting-apps',
        title: "Connecting the apps you'll automate",
        blocks: [
          {
            type: 'paragraphs',
            items: [
              "Automations are organized into groups, like folders for a business area such as Sales or Finance. Before recording the first automation in a group, connect the apps (websites) it uses, once per group rather than once per automation.",
            ],
          },
          {
            type: 'numbered',
            items: [
              "Open a group and find the Applications panel.",
              "Add an app: give it a name, its login page, and the page you land on once signed in successfully.",
              "Click Connect next to the app. A browser window opens to its login page, sign in normally.",
              "Once you land on the page you specified as signed in, the window closes on its own and the app shows as connected.",
            ],
          },
          {
            type: 'callout',
            title: 'Saved logins stay local',
            body: 'Every automation recorded in that group starts already signed in to every connected app. Saved sessions are stored locally and encrypted on your machine, and are never included in anything you submit.',
          },
        ],
      },
      {
        id: 'recording',
        title: 'Recording an automation',
        blocks: [
          {
            type: 'numbered',
            items: [
              'In a group, create a new automation with a name and a starting web address.',
              'Start the recording. A browser window opens, already signed in to the group\'s connected apps.',
              'Do the task exactly as you normally would: click, type, select menus, fill forms, switch tabs, upload files.',
              'Close the recording window and save it once you are done.',
            ],
          },
          {
            type: 'bullets',
            items: [
              'Multiple tabs: opening a new tab mid-task, or switching between tabs, is captured in order and replayed the same way later.',
              "File uploads: Conxa remembers the file's name, not its location on your computer, so anyone running the automation later supplies their own copy.",
              'Optional pop-ups: a cookie banner or confirm dialog you interacted with is flagged during review as a candidate to treat as optional, rather than guessed at automatically.',
            ],
          },
        ],
      },
      {
        id: 'compile',
        title: 'Compiling',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Compiling turns a saved recording into a structured automation, typically in under a minute to a few minutes depending on the length of the recording, with a progress view while it works.',
              'To do this, a copy of the recording video (with password boxes blurred) and details of the pages you recorded are sent to the building AI your admin chose. That is Conxa’s AI unless your company set up its own.',
              'A first compile uses one of your builds. Re-compiling an automation you have already compiled uses a build too. Questions and edits use your AI token allowance. Both are visible on screen.',
            ],
          },
        ],
      },
      {
        id: 'reviewing',
        title: 'Reviewing in Human Edit',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'After compiling, open the automation for review. This is where every step gets checked and fixed before it goes live.',
            ],
          },
          {
            type: 'bullets',
            items: [
              'Edit what a step does, or which input field it fills.',
              'Reorder, insert, or delete steps.',
              'Turn a value typed during recording into a variable the AI assistant asks for each time, instead of a fixed value.',
              'Fix a step pointing at the wrong element: change how it is found in the details of the step, or re-record from that step, and adjust what should be checked afterward to know it worked.',
            ],
          },
          {
            type: 'paragraphs',
            items: [
              'A banner at the top honestly reports whether the whole automation looks solid or has steps that need a second look, with links straight to any flagged step. Approving the automation packages it automatically if every automation in the group is compiled and approved, with no separate build step to remember.',
            ],
          },
        ],
      },
      {
        id: 'testing',
        title: 'Testing',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Before submitting, run the automation once in Conxa to watch it complete, or see exactly where it fails, before your team relies on it.',
            ],
          },
        ],
      },
      {
        id: 'publishing',
        title: 'Submitting, approval and release',
        blocks: [
          {
            type: 'numbered',
            items: [
              'Open the Publish page and pick the automation being sent.',
              'Review the plain-language summary of what is changing compared to the last released version.',
              'Enter a version number and short release notes, then submit.',
            ],
          },
          {
            type: 'callout',
            title: 'Submitting is not the same as releasing',
            body: 'Submitting prepares an immutable, numbered version. Making it go live to your team is a separate, deliberate action by an admin in the Conxa Cloud dashboard, so a submission never quietly reaches everyone without a second confirmation. Once released, everyone in the chosen group gets the update the next time they sign in to Conxa, with nothing to reinstall.',
          },
        ],
      },
      {
        id: 'troubleshooting',
        title: 'Troubleshooting',
        blocks: [
          {
            type: 'table',
            columns: ['Problem', 'What to do'],
            rows: [
              [
                'Setup or a download got stuck.',
                'Re-launch Conxa; setup resumes and skips anything already installed. On a corporate network, allow the addresses shown on the setup screen through your firewall.',
              ],
              [
                'Signed in, but the app did not notice.',
                'The sign-in window can take a few minutes to time out. Close and reopen Conxa, then try Sign In again.',
              ],
              [
                'An app shows as expired or not connected, but you are logged in on the website itself.',
                "Conxa keeps its own saved login separate from your regular browser. Reconnect (or Connect) that app's row and sign in inside the window it opens.",
              ],
              [
                'Recording will not start.',
                'Recording is blocked until every app the automation needs is connected in that group. Check the Applications panel for anything still needing sign-in.',
              ],
              [
                'A step keeps failing when testing.',
                "Open the step's reliability details in review; it usually shows the recorded element could not be found the same way anymore. Fix how it is found in the step's details, or re-record from that step, then re-test.",
              ],
              [
                'Out of builds or AI tokens.',
                'Check the usage meters at the top of the screen for what is left and when they reset. Editing steps directly does not use quota; only AI-assisted actions like re-generating a selector do.',
              ],
              [
                'Publish failed.',
                'Conxa states plainly what did not upload and why, and nothing partial is marked as submitted. Fix the issue shown and submit again; it is safe to retry.',
              ],
            ],
          },
        ],
      },
      {
        id: 'faq-access',
        title: 'Does Conxa need special access to the websites I automate?',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'No. It works the same way a person does, by opening a real browser and interacting with the page. There is nothing to configure on the target website itself.',
            ],
          },
        ],
      },
      {
        id: 'faq-logins',
        title: 'Where do the recorded logins get stored?',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              "Locally on your computer, encrypted. They are never uploaded, submitted, or included in anything sent to teammates.",
            ],
          },
        ],
      },
      {
        id: 'faq-redesign',
        title: 'What happens if the website changes after I release an automation?',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Small things such as slow pages, cookie banners and scrolling are handled automatically. If a button has been renamed slightly, Conxa picks it only when one option is a clear winner, and asks the person when two are equally close. Scheduled runs have nobody to ask, so they stop, tell you why, and send an alert. A bigger redesign needs the person who runs it to choose: let an AI finish the run and fix the workflow for everyone, or record the broken step again.',
            ],
          },
        ],
      },
      {
        id: 'faq-rollback',
        title: 'I released a bad version, can I undo it?',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              "Yes. From that automation's release history in the Conxa Cloud dashboard, an admin can roll back to any previously released version with no rebuild needed, and it only affects that one automation.",
            ],
          },
        ],
      },
    ],
    relatedSlugs: ['build-studio', 'platform', 'runtime', 'support'],
  },
  {
    slug: 'cloud',
    category: 'product',
    title: 'Conxa Cloud',
    eyebrow: 'Product docs',
    description:
      'What the cloud dashboard and backend coordinate for sign-in, approval, release, billing, teams, the audit trail and usage counts.',
    lastUpdated: UPDATED,
    readingTime: '7 min read',
    summary: [
      'Conxa Cloud is the hosted coordination layer for sign-in, groups, approval and release, billing, the audit trail, usage counts, and building AI calls for workspaces that use Conxa’s AI.',
      'It is not a remote workflow execution environment.',
      'Cloud routes are authenticated where required and public only where a download, an update check or a legal page requires it.',
    ],
    sections: [
      {
        id: 'cloud-role',
        title: 'Cloud role',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Conxa Cloud gives a workspace one central place to manage who can build and run, which groups see which workflows, which versions are approved and released, billing, and a record of what happened. It exists so builders and teammates never exchange workflow files by hand.',
              'The cloud backend exposes API routes under one versioned API path. The Conxa app and the dashboard use them with Clerk authentication where required.',
            ],
          },
        ],
      },
      {
        id: 'hosted-assets',
        title: 'Workflows, approval and release',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'A workspace has one set of released workflows. A builder submits a numbered version, an admin approves it and releases it to a group, and everyone in that group receives it when they sign in to Conxa on their own computer. An admin can roll a workflow back to an earlier released version in one click.',
              'When a run stops because a website changed, a person can let an AI finish the run and fix the workflow. The fix is submitted as a new version that shows which steps changed. It reaches other people only after the admin approves it, or automatically if the admin turned on automatic approval for that workflow.',
            ],
          },
        ],
      },
      {
        id: 'ai-choice',
        title: 'Whose AI does the work',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'The admin sets two things on every plan: the Building AI (compiling, questions, repair) and the Running AI (chat and reading a spreadsheet). Each can be Conxa’s AI, the company’s own AI (a provider key or a company gateway), or, for chat on computers with 12 GB or more of memory, a small model on the person’s own computer.',
              'When a setting uses the company’s AI, the computer calls it directly and Conxa Cloud never sees the request. There is no quiet fallback to Conxa’s AI: if the company’s AI fails, the job waits or stops with a plain message.',
              'A company gateway is the safer way to use your own AI. The computer gets a short-lived sign-in ticket instead of the provider key, and your gateway checks it with Conxa. Giving the key itself to computers works, but any person who controls their computer could read it.',
            ],
          },
        ],
      },
      {
        id: 'llm-proxy',
        title: 'Building AI proxy',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'When a workspace uses Conxa’s AI, the app uses the cloud as an authenticated proxy during compilation and repair. The proxy centralizes provider keys, plan checks and metering so individual builders do not configure providers locally.',
              'AI is used for building, for chat and for reading a spreadsheet. Running a step is never moved into the cloud. By default a run asks no AI at all.',
              'The app also uploads a copy of each recording video through the cloud to a video-analysis service, unless the admin turned video off.',
            ],
          },
        ],
      },
      {
        id: 'telemetry',
        title: 'Usage counts and the audit trail',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'A run reports codes and counts only: which workflow and version, whether it finished, which step stopped it, how long it took, and the kind of failure. It never reports a value a person typed, text read from a page, a label or an address. The report also carries the computer name.',
              'The audit trail is one record per workspace that nobody can edit. It shows who built, approved, released and ran each workflow, which AI did each job, and every setting change.',
            ],
          },
        ],
      },
      {
        id: 'cloud-boundaries',
        title: 'Cloud boundaries',
        blocks: [
          {
            type: 'bullets',
            items: [
              'Cloud APIs coordinate sign-in, approval, release, update checks, usage counts, billing, and team access.',
              'The dashboard can show workspace usage and run health but does not operate any website for a customer.',
              'The cloud may store workflow content in plain text because workflows are data-only; sensitive auth files are excluded from build output.',
              'Contractual SLAs or custom retention terms should be handled through a written order form or enterprise agreement.',
            ],
          },
        ],
      },
    ],
    relatedSlugs: ['platform', 'billing', 'security', 'data-processing'],
  },
  {
    slug: 'runtime',
    category: 'product',
    title: 'How Runs Work On Your Computer',
    eyebrow: 'Product docs',
    description:
      'How the Conxa engine receives released workflows, runs them in a browser on your own computer, asks you when it is unsure, and stops safely when nobody is watching.',
    lastUpdated: UPDATED,
    readingTime: '7 min read',
    summary: [
      'The Conxa engine runs inside the app on the person’s computer. It receives released workflows when the person signs in, runs them locally, and reports codes and counts only.',
      'A run asks no AI by default. When something is unclear it asks the person if they are watching, and stops and alerts if nobody is.',
      'Browser sessions and website credentials stay on the computer and are never part of a workflow.',
    ],
    sections: [
      {
        id: 'engine',
        title: 'The local engine',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'The engine is part of the Conxa app. It opens a browser on the person’s computer, runs the released steps, checks that each step did what it should, and writes the results to the person’s own screen and files.',
              'Because it runs locally, the engine uses the person’s own browser sign-ins without a remote execution service. What a run reads from a page is shown to the person and saved on their computer. It is not sent to Conxa or to any AI.',
            ],
          },
        ],
      },
      {
        id: 'skill-sync',
        title: 'Getting workflows',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'When a person signs in to Conxa, the app registers that computer and downloads the released workflows for the groups the person belongs to. Files are verified and written atomically so a failed update does not leave a half-written workflow in place.',
              'The sign-in token belongs to that person. There is no company-wide key. If a person is removed or their access is revoked, the next sync empties the list on that computer.',
            ],
          },
        ],
      },
      {
        id: 'execution',
        title: 'A run, step by step',
        blocks: [
          {
            type: 'numbered',
            items: [
              'The person fills in the form, asks in chat, uses a schedule, or runs a spreadsheet list one row at a time.',
              'The engine loads the workflow and opens a browser.',
              'Each step finds its target with the recorded element details, accessibility signals and recovery rules. It acts only when it finds one clear winner.',
              'Checks confirm that each step produced the expected result.',
              'The engine reports codes and counts for the audit trail and shows the full results to the person.',
            ],
          },
        ],
      },
      {
        id: 'recovery',
        title: 'When something is not clear or breaks',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Routine drift is handled by rules that run on the computer and use no AI: a slightly renamed button, a menu that moved, a popup that sometimes appears. When two choices match equally well, a run the person is watching asks which one. A scheduled run stops and tells the person.',
              'If a step fails because the website changed, Conxa stops and asks. The person can try again, let an AI finish the run and fix the workflow for everyone (after seeing which AI and what it will see), or record the broken step again. If the website itself is down or rejects a form, the run ends and says so.',
              'A popup that needs a real decision is never answered on anyone’s behalf.',
            ],
          },
        ],
      },
      {
        id: 'local-storage',
        title: 'Storage on the computer',
        blocks: [
          {
            type: 'table',
            columns: ['Data', 'Typical location', 'Purpose'],
            rows: [
              [
                'Workflows',
                'Conxa folder in the person’s user profile',
                'Defines what the person can run.',
              ],
              [
                'Sign-in token',
                'OS keychain where supported',
                'Authenticates sync and reports for that person on that computer.',
              ],
              [
                'Browser session',
                'Local encrypted cache',
                'Keeps website sign-ins on the computer.',
              ],
              [
                'Run results and logs',
                'Local folders, plus codes and counts in the cloud audit trail',
                'Shows the person what happened and supports debugging.',
              ],
            ],
          },
        ],
      },
    ],
    relatedSlugs: ['platform', 'security', 'privacy'],
  },
  {
    slug: 'security',
    category: 'trust',
    title: 'Security',
    eyebrow: 'Trust and security',
    description:
      'Security boundaries, local execution guarantees, auth handling, token storage, and practical operational limits.',
    lastUpdated: UPDATED,
    readingTime: '10 min read',
    summary: [
      'Conxa separates AI-assisted building, cloud coordination, and local runs.',
      'Target-site browser session state is local and excluded from build output.',
      'Workspace access uses Clerk authentication, each computer syncs with the signed-in person’s own token, and browser sessions are encrypted locally where supported.',
    ],
    sections: [
      {
        id: 'security-principles',
        title: 'Security principles',
        blocks: [
          {
            type: 'bullets',
            items: [
              'Keep workflow runs on the computer of the person who runs them.',
              'Exclude auth files and browser storage state from build output.',
              'Use the cloud for coordination and telemetry, not remote operation of customer applications.',
              'Prefer deterministic rules; a run asks no AI unless a person says so after a failure.',
              'Make operational limits explicit instead of presenting incomplete controls as certifications.',
            ],
          },
        ],
      },
      {
        id: 'identity-and-access',
        title: 'Identity and access',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'The cloud dashboard uses Clerk-based authentication for workspace access. API requests that require a signed-in user are protected through the authenticated frontend and backend route model.',
              'The Conxa app signs a person in through the browser. Each computer then syncs workflows with that person’s own token. There is no company-wide sync key. An agent token is never an admin token, and roles come from the server, never from what the app says.',
            ],
          },
        ],
      },
      {
        id: 'local-session-security',
        title: 'Local browser sessions',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Browser session state for target applications is treated as sensitive. Recording sign-ins and run browser sessions are local state, not workflow content.',
              'Browser sessions are encrypted at rest on the person’s computer using local key material where the runtime environment supports it. Customers should still control endpoint security, OS account access, disk encryption, and browser profile hygiene.',
            ],
          },
          {
            type: 'callout',
            title: 'Auth file exclusion',
            body: 'The build pipeline is expected to reject build inputs that contain auth files. Released workflows contain workflow data, not target-site credentials.',
          },
        ],
      },
      {
        id: 'data-protection',
        title: 'Data protection controls',
        blocks: [
          {
            type: 'table',
            columns: ['Control', 'Current behavior'],
            rows: [
              [
                'Transport security',
                'Cloud communication should use HTTPS in production deployments.',
              ],
              [
                'Workspace auth',
                'Dashboard access is tied to authenticated Clerk users and workspace context.',
              ],
              [
                'Browser session storage',
                'Target-site browser sessions stay local and are encrypted at rest where supported.',
              ],
              [
                'Workflow integrity',
                'Sync verifies workflow content and writes updates atomically.',
              ],
              [
                'Telemetry scope',
                'A run reports codes and counts and the computer name, never a typed value, page text, label or address.',
              ],
            ],
          },
        ],
      },
      {
        id: 'operational-limits',
        title: 'Known operational limits',
        blocks: [
          {
            type: 'bullets',
            items: [
              'A company that gives its AI provider key to employees’ computers should know a person who controls their computer could read it. Use a company gateway, which hands each computer a short-lived ticket instead, to avoid this.',
              'Custom retention and contractual security terms should be captured in a written enterprise agreement.',
              'Conxa does not claim SOC 2, ISO 27001, HIPAA, PCI DSS, or similar certification on these public docs pages unless a signed compliance artifact says otherwise.',
              'Customers remain responsible for target-application authorization, user access rights, endpoint protection, and compliance requirements that apply to their own data.',
            ],
          },
        ],
      },
      {
        id: 'reporting',
        title: 'Reporting security issues',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              `Report suspected security issues to ${SUPPORT_EMAIL}. Include the affected workspace, timestamps, reproduction steps, and whether any workflow or token may have been exposed.`,
              'Do not send target-site passwords, browser storage files, or production customer data unless Conxa support explicitly requests a secure transfer path.',
            ],
          },
        ],
      },
    ],
    relatedSlugs: ['privacy', 'data-processing', 'runtime', 'support'],
    references: [
      {
        label: 'FTC Privacy and Security business guidance',
        href: 'https://www.ftc.gov/business-guidance/privacy-security',
      },
      {
        label: 'India Digital Personal Data Protection Act, 2023',
        href: 'https://www.indiacode.nic.in/handle/123456789/22037?view_type=browse',
      },
    ],
  },
  {
    slug: 'privacy',
    category: 'legal',
    title: 'Privacy Policy',
    eyebrow: 'Legal',
    description:
      'How CONXA collects, uses, stores, shares, and protects information across the website, dashboard, the Conxa app, cloud services, and run reports.',
    lastUpdated: UPDATED,
    readingTime: '14 min read',
    summary: [
      'CONXA collects account, workspace, billing, product usage, workflow, support, and run-report information needed to provide the service.',
      'The Conxa app is a desktop app. Saved sign-ins stay on your computer, but building a workflow sends a copy of the recording video and details of the recorded pages to the AI your admin chose, which is CONXA’s AI unless your company set up its own.',
      'When your company has workspace sync switched on, workflows, recorded steps and chats are also copied to storage for authorized people in your company.',
      'A run asks no AI by default, and what a run reads from a page stays on your computer. Browser session files are local-only state and are never uploaded.',
      'CONXA does not sell personal information or use advertising cookies by default.',
    ],
    sections: [
      {
        id: 'scope',
        title: 'Scope of this policy',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'This Privacy Policy explains how CONXA handles information when you visit the website, sign in to the cloud dashboard, use the Conxa app, submit or run workflows, contact support, or use billing features.',
              'If your organization signs a separate agreement, data processing addendum, order form, or enterprise security document with CONXA, that written agreement controls where it conflicts with this public policy.',
            ],
          },
        ],
      },
      {
        id: 'information-collected',
        title: 'Information we collect',
        blocks: [
          {
            type: 'table',
            columns: ['Category', 'Examples', 'Purpose'],
            rows: [
              [
                'Account and identity information',
                'Name, email, organization, sign-in identifiers, workspace role, and authentication metadata from Clerk or similar providers.',
                'Create accounts, secure dashboard access, manage workspaces, and support account recovery.',
              ],
              [
                'Workspace and workflow information',
                'Company names, workflow names, workflow versions, groups, approval and release status, usage meters, and the audit trail of who built, approved, released and ran each workflow and which AI did each job.',
                'Host workflows, show dashboard state, enforce plan limits, and deliver updates.',
              ],
              [
                'Build and compile information',
                'A copy of the recording video, recorded workflow metadata, step descriptions, selected screenshots, page signals, your answers to questions about a workflow, validation settings, and compile logs where submitted for AI assistance.',
                'Generate and improve workflows, troubleshoot build failures, and meter compile usage.',
              ],
              [
                'Billing information',
                'Plan tier, subscription status, payment provider identifiers, billing period, checkout events, and invoice-related metadata.',
                'Operate subscriptions, process payments, prevent fraud, and maintain tax or accounting records.',
              ],
              [
                'Run reports',
                'Workflow identifiers, run status, the kind of failure, which step stopped a run, timestamps, recovery counts, duration, compact error codes, engine version, installed workflow versions, update errors, computer name, operating system user name, system version and processor type, and an installation identifier. The shape of an unexpected pop-up or of a redesigned page, with numbers, email addresses and quoted text removed, is reported only if your admin turned on sharing the shape of new failures. Reports about a run never include screenshots, typed values, text read from a page, labels or addresses.',
                'Provide observability, diagnose failures, improve reliability, and measure product health.',
              ],
              [
                'Device and network information',
                'A hashed identifier of the computer, and the IP address of requests.',
                'Enforce plan limits on machines, secure the service, and investigate abuse.',
              ],
              [
                'Chat information',
                'Messages you type into chat. Chat is sent only workflow names, input names, whether recent runs finished and your message. It is never sent what a run read or returned.',
                'Answer you and carry out what you ask.',
              ],
              [
                'Legal acceptance records',
                'Your user ID, email, name, workspace, and role; the version and content hashes of the Terms and Privacy Policy you accepted; the server timestamp; your IP address at that moment; the Conxa app version; and a hashed identifier of the computer.',
                'Record and evidence your agreement to the CONXA terms, and establish which version of each document you accepted. Retained for as long as needed to evidence the agreement.',
              ],
              [
                'Support information',
                'Messages, bug reports, screenshots, logs, attachments, contact details, and diagnostic context that you choose to send.',
                'Respond to support requests and investigate incidents.',
              ],
            ],
          },
        ],
      },
      {
        id: 'local-only-data',
        title: 'Local-only browser session data',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Target-application browser sessions can contain cookies, local storage, and authentication state. CONXA treats this as sensitive local state. It is used by the Conxa app on your computer and is never included in a workflow or uploaded.',
              'The app stores browser sessions locally and encrypts them at rest where supported. You should not upload auth files, browser profiles, passwords, or raw customer credentials to CONXA support unless a secure support process is agreed first.',
            ],
          },
        ],
      },
      {
        id: 'build-studio-local-data',
        title: 'What the Conxa app keeps on your computer',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'The Conxa app is a desktop application. Workflow recordings, page snapshots, screenshots, compiled workflows, run results and downloaded files are written to your own computer. Parts of your work leave it when you build, submit or send them, or through workspace sync, as described below.',
              'Your Conxa sign-in tokens are stored in the operating system credential store, not in ordinary files. Your acceptance of the Terms and this policy is recorded on CONXA servers against your signed-in account, so the app does not ask again and so CONXA holds a record of the agreement (see the legal acceptance records row above).',
              'Content leaves your machine when you sign in, when you ask the app to compile or repair a workflow or answer in chat, when you submit a workflow, when you send support material, through workspace sync, and as the product and telemetry events described above.',
            ],
          },
        ],
      },
      {
        id: 'recording-video',
        title: 'Your recording video',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'To understand a recording, the app makes a copy of the recording video and uploads it through CONXA Cloud to TwelveLabs, a video-analysis company. Your admin can turn this off for the workspace, and then no video is uploaded.',
              'Password boxes are blurred in that copy. The blur follows where a box was on screen, so it can miss a box that moves. Everything else visible in the recording is sent as recorded, which can include names, amounts, messages and other information on the pages you open. Record with test data where you can.',
              'When the analysis ends, CONXA asks TwelveLabs to delete its copy. Practice demos inside the app do not upload a video.',
            ],
          },
        ],
      },
      {
        id: 'how-used',
        title: 'How we use information',
        blocks: [
          {
            type: 'bullets',
            items: [
              'Provide, secure, and operate the website, dashboard, the Conxa app, cloud APIs, and update services.',
              'Authenticate users, manage workspace membership, and enforce plan entitlements and the limits your admin sets.',
              'Compile and repair workflows, and answer in chat, when you ask for AI assistance.',
              'Host workflows, deliver approved versions to the computers of the people they are released to, and deliver app updates.',
              'Process payments and maintain subscription records.',
              'Send service messages, security notices, support responses, and operational updates.',
              'Detect abuse, investigate failures, maintain logs, and improve product reliability.',
              'Comply with applicable law, accounting duties, dispute resolution, and legal process.',
            ],
          },
        ],
      },
      {
        id: 'llm-processing',
        title: 'AI model processing',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'CONXA sends requests to outside AI model providers when the app compiles or repairs a workflow, asks you questions about it, answers in chat, or reads a spreadsheet you uploaded, if your workspace uses CONXA’s AI for that job. A run itself asks no AI unless you choose, after a failure, to let an AI finish the run and fix the workflow.',
              'What is sent depends on the feature. It can include screenshots, details of the page and its elements, step descriptions, your answers, your chat messages and the results of chat actions. It should not include saved sign-in files or passwords.',
              'At the date of this policy, requests for Trial, Office and Company go through OpenRouter to models from DeepSeek and Z.ai. Requests for Business and Enterprise go to Anthropic (Claude), with a Z.ai model through OpenRouter as a backup. OpenRouter may send a request to any hosting company that serves the model, in any country.',
              'For steps that start work, such as sending or saving, a short description of the step is also sent through OpenRouter to an OpenAI model that helps choose how to check the result. It is not sent typed values, file names, web addresses or screenshots. A name written in plain words inside a description can still be included.',
              'On every plan, your admin can choose the AI for building and the AI for running. If a job is set to your company’s own AI, your computer calls that AI directly and CONXA Cloud does not see the request. If your company gives the AI’s key to computers, a person who controls their computer could read it, so CONXA also offers a company gateway: the computer gets a short-lived sign-in ticket from CONXA and your gateway checks it. If a company AI fails, the job waits or stops. It never falls back to CONXA’s AI. The recording video and the step-check model described above are not covered by this choice unless your admin sets video to be skipped.',
              'On a computer with 12 GB or more of memory, your admin can set chat to use a small AI model that runs on that computer. The app downloads the model and its runner once, and chat then does not leave the computer.',
            ],
          },
        ],
      },
      {
        id: 'workspace-sync',
        title: 'Workspace sync',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Workspace sync applies only when it is switched on for your company. While it is on, the app copies the following so that another person your admin has authorized for the same group can continue your work:',
            ],
          },
          {
            type: 'bullets',
            items: [
              'Workflows and compiled skills.',
              'Recorded steps and page details captured while recording (what you clicked and typed into pages, with passwords left out), and the model description of the recording.',
              'The questions asked about a workflow, your answers and your chat history.',
              'Group settings, without any saved sign-in.',
              'Your general chats and remembered answers, visible only to you.',
            ],
          },
          {
            type: 'paragraphs',
            items: [
              'Sync never copies screen video, screenshots, downloaded files, saved sign-ins and cookies, or the values you typed into a test.',
              'Where synced files are stored depends on your plan. On Trial, Office, Company and Business they are stored on CONXA Cloud. On Enterprise they stay on your computers unless your admin connects your company storage, in which case file contents go to that storage and CONXA keeps only the list of files, who changed them and who may see them.',
              'People your admin gives permission to the group, and your admin, can see synced work. Deleting a workflow in the app removes it from sync. Ask your admin, or contact us, to have stored copies erased.',
            ],
          },
        ],
      },
      {
        id: 'running-workflows',
        title: 'When workflows run',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Workflows run on your computer. The app reports to CONXA whether steps worked, which step stopped a run and the kind of failure, and the computer details listed above. It never reports what a run read or returned.',
              'If you choose to let an AI finish a failed run, you first see which AI it is and that it will see the page. It sees that page and a picture of it. What it did is turned into a proposed fix to the workflow that goes to your admin for approval.',
              'A scheduled run that stops can send an email alert to the person who owns the schedule. CONXA uses Resend for that.',
              'You sign in to CONXA on each computer. CONXA then stores your email, the computer name and an installation identifier, and your admin can see and remove that computer.',
              'To enforce limits your admin sets, CONXA records AI credit use by person, workflow, group and app. Your admin can see these totals.',
            ],
          },
        ],
      },
      {
        id: 'sharing',
        title: 'How information is shared',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'CONXA uses the outside companies below to deliver the product. Each receives only what its job needs, and each has its own terms and privacy policy.',
            ],
          },
          {
            type: 'table',
            columns: ['Company', 'What it receives', 'Why'],
            rows: [
              ['Render', 'The information stored on CONXA servers.', 'Hosts the CONXA Cloud service and database.'],
              ['Vercel', 'Website visits and dashboard traffic, including IP address.', 'Hosts the website and dashboard.'],
              ['Clerk', 'Name, email, organization, role, sign-in activity and sign-in cookies.', 'Sign-in, teams and invitations.'],
              ['Cashfree', 'Email, workspace identifier, plan and amount. Payment details are entered with Cashfree.', 'Payments.'],
              ['Resend', 'Bug report text, attachments, contact email, workspace and page address; and the email address and workflow name of a stopped scheduled run.', 'Delivers bug reports and run alerts by email.'],
              ['TwelveLabs', 'A copy of the recording video.', 'Video analysis while building.'],
              ['OpenRouter', 'AI requests: screenshots, page details, descriptions, answers and chat messages.', 'Passes requests to AI models.'],
              ['DeepSeek and Z.ai (models used through OpenRouter)', 'AI requests.', 'AI assistance.'],
              ['Anthropic', 'AI requests.', 'AI assistance.'],
              ['OpenAI (through OpenRouter)', 'Short step descriptions, button labels and input names.', 'Helps choose how to check a step.'],
              ['GitHub', 'IP address and request details.', 'Delivers app downloads and updates, and the chat model runner.'],
              ['Hugging Face', 'IP address and request details.', 'Delivers the small chat model when a computer downloads it.'],
              ['Microsoft', 'IP address and request details.', 'Delivers the browser engine download.'],
                            ['Google', 'Words typed into the Conxa browser address bar that are not a web address.', 'Web search.'],
            ],
          },
          {
            type: 'paragraphs',
            items: [
              'CONXA may disclose information when required by law, to protect users or the service, to investigate abuse, in connection with a business transaction, or with your direction or consent.',
            ],
          },
          {
            type: 'callout',
            title: 'No sale of personal information',
            body: 'CONXA does not sell personal information and does not use advertising cookies by default. If advertising or cross-context behavioral tracking is added later, this policy and cookie disclosures should be updated before use.',
          },
        ],
      },
      {
        id: 'retention',
        title: 'Retention',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'CONXA keeps information for as long as needed to provide the service, maintain business records, comply with legal obligations, resolve disputes, enforce agreements, and protect the service.',
              'Retention may vary by plan and data type. Run reports are not retained on the free trial tier, is kept 90 days on Office and Company and 1 year on Business, and follows contract terms on Enterprise. Support records and billing records may be kept longer when needed for accounting, tax, fraud prevention, or legal reasons.',
            ],
          },
        ],
      },
      {
        id: 'rights',
        title: 'Your privacy rights',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Depending on where you live, you may have rights to access, correct, delete, restrict, object to, export, or receive information about personal data processing. You may also have rights related to consent withdrawal, grievance redressal, nomination, or non-discrimination.',
              `To make a request, contact ${SUPPORT_EMAIL}. We may need to verify your identity and workspace authority before acting on a request. If your employer or customer organization controls the workspace, CONXA may direct your request to that organization where appropriate.`,
            ],
          },
        ],
      },
      {
        id: 'children',
        title: 'Children',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'CONXA is a business software platform. It is not directed to children, and users should not create accounts or submit personal information if they are not legally permitted to use business software services in their jurisdiction.',
            ],
          },
        ],
      },
      {
        id: 'international',
        title: 'International transfers',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'CONXA processes information in countries other than your own through the companies listed above. The companies that make some of the AI models used, including DeepSeek and Z.ai, are based in China. Where required, transfer safeguards should be addressed through customer agreements, subprocessors, or applicable statutory mechanisms.',
            ],
          },
        ],
      },
      {
        id: 'contact',
        title: 'Contact',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              `For privacy questions, data requests, or complaints, contact ${SUPPORT_EMAIL}. Enterprise customers should also use any support channel or contract contact specified in their order form.`,
            ],
          },
        ],
      },
    ],
    relatedSlugs: ['data-processing', 'cookies', 'security', 'terms'],
    references: [
      {
        label: 'India Digital Personal Data Protection Act, 2023',
        href: 'https://www.indiacode.nic.in/handle/123456789/22037?view_type=browse',
      },
      {
        label: 'California CCPA overview',
        href: 'https://oag.ca.gov/privacy/ccpa',
      },
      {
        label: 'ICO privacy information guidance',
        href: 'https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/the-right-to-be-informed/what-privacy-information-should-we-provide/',
      },
    ],
  },
  {
    slug: 'terms',
    category: 'legal',
    title: 'Terms And Conditions',
    eyebrow: 'Legal',
    description:
      'Terms for using CONXA websites, the dashboard, the Conxa app, cloud APIs, workflow hosting, approval and release, and the local engine, including the Conxa app software licence.',
    lastUpdated: UPDATED,
    readingTime: '16 min read',
    summary: [
      'These terms apply to use of CONXA unless a signed agreement or order form says otherwise.',
      'The Conxa app is licensed per person and per computer, not sold: it may not be modified, reverse-engineered, resold, white-labeled, or made available to third parties.',
      'Customers keep ownership of their workflows and customer content, while CONXA receives the rights needed to provide the service.',
      'Customers are responsible for target-application authorization, lawful workflow use, endpoint security, and plan compliance.',
    ],
    sections: [
      {
        id: 'agreement',
        title: 'Agreement to terms',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'These Terms and Conditions govern access to and use of CONXA websites, cloud dashboard, the Conxa app, the local engine, workflow hosting, approval and release, support, and related services.',
              'If your organization has a signed agreement, order form, data processing addendum, or enterprise terms with CONXA, that written agreement controls where it conflicts with these public terms.',
            ],
          },
        ],
      },
      {
        id: 'accounts',
        title: 'Accounts and workspace responsibility',
        blocks: [
          {
            type: 'bullets',
            items: [
              'You must provide accurate account and workspace information.',
              'You are responsible for activity under your account and for keeping sign-in credentials secure.',
              'Workspace admins are responsible for inviting appropriate users and removing users who no longer need access.',
              'You must promptly notify CONXA if you suspect unauthorized account, token, or workspace access.',
            ],
          },
        ],
      },
      {
        id: 'build-studio-license',
        title: 'Conxa app software licence',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'The Conxa app is licensed to you, not sold. Subject to your plan and to these terms, CONXA grants you a limited, non-exclusive, non-transferable, revocable licence to install and run the Conxa app on computers you or your organization own or control, for the people and computers your plan or order form permits.',
              'The licence is granted for your internal business purpose of recording, compiling, testing, submitting, and running your own workflows. It ends automatically when your subscription ends, when your plan no longer covers the person or computer, or when CONXA terminates access under these terms. On termination you must stop using the Conxa app and remove it from your computers.',
            ],
          },
        ],
      },
      {
        id: 'build-studio-restrictions',
        title: 'Conxa app restrictions',
        intro:
          'Except where a right below cannot lawfully be restricted, and except to the extent CONXA has agreed otherwise in a signed agreement, you must not:',
        blocks: [
          {
            type: 'bullets',
            items: [
              'Copy, modify, adapt, translate, patch, or create derivative works of the Conxa app or any part of it, including its installer, bundled backend, and the local engine.',
              'Reverse-engineer, decompile, disassemble, or otherwise attempt to derive the source code, algorithms, model prompts, selector-generation logic, or internal data formats of the Conxa app, except to the extent that this restriction is prohibited by applicable law or that applicable law grants you a non-waivable interoperability right, and then only after you have first asked CONXA in writing for the information you need.',
              'Circumvent, disable, or tamper with licensing checks, entitlement limits, plan limits, update checks, integrity checks, signature verification, or usage reporting built into the Conxa app.',
              'Rent, lease, lend, sell, resell, sublicense, assign, white-label, rebrand, or otherwise transfer the Conxa app, or make it available to any third party, whether for a fee or free of charge.',
              'Operate the Conxa app as, or as part of, a service bureau, managed service, hosted service, agency offering, or any arrangement where a third party uses the Conxa app through you.',
              'Share your sign-in credentials or workspace access with people outside the users your plan covers, or use the Conxa app on more computers than your plan permits.',
              'Remove, obscure, or alter any copyright, trademark, licence, version, or attribution notice in the Conxa app, its installer, or its output.',
              'Publish benchmarks, security-test results, or reverse-engineering findings about the Conxa app without CONXA written consent, other than a good-faith vulnerability report sent privately to CONXA.',
            ],
          },
          {
            type: 'callout',
            title: 'Reporting instead of probing',
            body: 'If you believe the Conxa app has a security defect, report it privately to ' +
              SUPPORT_EMAIL +
              '. Good-faith private reporting is welcome and is not a breach of these restrictions.',
          },
        ],
      },
      {
        id: 'ownership-and-outputs',
        title: 'Ownership, and what you may do with what you build',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'CONXA and its licensors own all right, title, and interest in the Conxa app, the CONXA cloud services, the local engine, the recorder, the compiler, the element-identity and self-healing recovery logic, the templates shipped inside generated workflows, and all related intellectual property. These terms grant you the licence described above and no other rights, express or implied.',
              'The workflows and workflow content you create with the Conxa app are yours. Subject to your plan capabilities and to the acceptable-use rules in these terms, you may use them and release them to the people and groups in your own workspace.',
              'That covers what you build, never the tool that built it. Distributing, reselling, white-labeling, or otherwise providing the Conxa app itself, in whole or in part, is not permitted.',
              'Workflows run on the CONXA engine under the licence above. You must not modify, repackage, or strip the engine, and you must not represent it as your own software.',
            ],
          },
        ],
      },
      {
        id: 'customer-content',
        title: 'Customer content and workflows',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'You retain ownership of workflow recordings, workflow names, step descriptions, screenshots, workflow metadata, workflow content, support materials, and other content you submit or create through CONXA.',
              'You grant CONXA the rights needed to host, process, transmit, analyze, compile, update, support, secure, and operate that content for the service. This includes using the service providers, AI model providers and video-analysis provider named in the Privacy Policy.',
              'You represent that you have the rights and permissions needed to record workflows, automate the target application, submit and release workflows, and process any data involved in those workflows.',
            ],
          },
        ],
      },
      {
        id: 'local-execution',
        title: 'Local execution responsibilities',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'CONXA workflows run on the computer of the person who runs them, through the local engine. You are responsible for ensuring that each person is authorized to access the target application and perform the workflow being automated.',
              'You are responsible for endpoint security, operating system permissions, target-site account controls, browser session hygiene, and compliance with your own contracts and policies for the software being operated.',
            ],
          },
        ],
      },
      {
        id: 'subscriptions',
        title: 'Subscriptions and payment',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Paid plans are subscription services unless an order form says otherwise. Self-serve paid checkout uses Cashfree or another payment provider. Enterprise plans may use custom procurement, invoicing, and written commercial terms.',
              'Plan limits may include seats, computers, monthly builds, and AI credits, along with which capabilities a plan unlocks, such as dashboard and audit-log depth. Only Business and Enterprise can use the company’s own AI. CONXA may enforce these limits automatically through the dashboard, the Conxa app, backend APIs, or support processes.',
              'Taxes, payment fees, foreign exchange costs, and bank charges may apply depending on the payment method, jurisdiction, and customer setup.',
            ],
          },
        ],
      },
      {
        id: 'acceptable-use',
        title: 'Acceptable use',
        blocks: [
          {
            type: 'bullets',
            items: [
              'Do not use CONXA to access systems without authorization.',
              'Do not submit workflows that contain passwords, session cookies, malware, credential stealers, or intentionally harmful automation.',
              'Do not bypass rate limits, plan limits, security controls, workspace boundaries, or technical restrictions.',
              'Do not use CONXA to violate laws, third-party rights, target-application terms, privacy obligations, or employment policies.',
              'Do not interfere with the service, probe for vulnerabilities without authorization, or attempt to extract another workspace data.',
            ],
          },
        ],
      },
      {
        id: 'third-party-services',
        title: 'Third-party services',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'CONXA depends on third-party services such as identity providers, payment processors, hosting platforms, model providers, browsers, operating systems, and target applications. Those services may have their own terms and privacy policies.',
              'CONXA is not responsible for target-application behavior, target-application availability, customer endpoint configuration, or third-party provider outages outside CONXA control.',
            ],
          },
        ],
      },
      {
        id: 'service-changes',
        title: 'Service changes and availability',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'CONXA may change, improve, suspend, remove, or limit features as the product evolves. Public docs describe current intended behavior and may be updated over time.',
              'No public docs page creates a service-level agreement, uptime commitment, support response time, security certification, or custom compliance obligation unless that commitment is included in a signed agreement.',
            ],
          },
        ],
      },
      {
        id: 'disclaimers',
        title: 'Disclaimers and limitation of liability',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'To the maximum extent permitted by law, CONXA is provided on an as-is and as-available basis. CONXA does not guarantee that every workflow will compile, recover, execute, or remain compatible with future target-application changes.',
              'To the maximum extent permitted by law, CONXA is not liable for indirect, incidental, special, consequential, exemplary, or punitive damages, or for lost profits, lost revenue, lost data, business interruption, target-application account action, or unauthorized customer-side use.',
            ],
          },
        ],
      },
      {
        id: 'termination',
        title: 'Suspension and termination',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'CONXA may suspend or terminate access if you violate these terms, fail to pay, create security risk, misuse the service, or use the platform in a way that may harm CONXA, users, third parties, or target applications.',
              'You may stop using CONXA at any time. Some records may remain as needed for billing, security, legal, backup, dispute, or compliance purposes.',
            ],
          },
        ],
      },
      {
        id: 'governing-law',
        title: 'Governing law and disputes',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'These public terms are drafted for an India-oriented SaaS service. Unless a signed agreement says otherwise, disputes should first be escalated to CONXA support for good-faith resolution.',
              'The exact governing law, venue, arbitration, tax, and procurement language for enterprise customers should be set in the signed order form or master agreement rather than inferred from public docs.',
            ],
          },
        ],
      },
      {
        id: 'contact',
        title: 'Contact',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              `Questions about these terms can be sent to ${SUPPORT_EMAIL}.`,
            ],
          },
        ],
      },
    ],
    relatedSlugs: ['privacy', 'acceptable-use', 'billing', 'support'],
  },
  {
    slug: 'cookies',
    category: 'legal',
    title: 'Cookie Policy',
    eyebrow: 'Legal',
    description:
      'How CONXA uses essential cookies and similar technologies for authentication, checkout, security, and service operation.',
    lastUpdated: UPDATED,
    readingTime: '6 min read',
    summary: [
      'CONXA uses cookies and similar browser storage primarily for essential website, authentication, security, and checkout functions.',
      'CONXA does not use advertising cookies by default.',
      'Users can manage cookies through browser settings, but blocking essential cookies may break sign-in or checkout.',
    ],
    sections: [
      {
        id: 'what-cookies-are',
        title: 'What cookies are',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Cookies are small files or browser storage entries used by websites and service providers to remember sessions, preferences, security state, and device information. Similar technologies include local storage, session storage, pixels, and SDK-managed browser state.',
            ],
          },
        ],
      },
      {
        id: 'cookies-used',
        title: 'Cookies and storage we use',
        blocks: [
          {
            type: 'table',
            columns: ['Category', 'Purpose', 'Examples'],
            rows: [
              [
                'Essential service cookies',
                'Keep the website, dashboard, and route protection working.',
                'Session state, CSRF protection, routing state, and security checks.',
              ],
              [
                'Authentication cookies',
                'Support sign-in, sign-up, organization switching, and account security.',
                'Cookies or browser state set by Clerk or similar identity services.',
              ],
              [
                'Checkout cookies',
                'Support payment checkout and fraud prevention.',
                'Cookies or scripts used by Cashfree during checkout flows.',
              ],
              [
                'Local preferences',
                'Remember interface state or reduce repeated prompts.',
                'Theme, dismissal, or dashboard state where implemented.',
              ],
            ],
          },
        ],
      },
      {
        id: 'no-ad-cookies',
        title: 'No advertising cookies by default',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'CONXA does not use advertising cookies, ad retargeting pixels, or cross-context behavioral advertising cookies by default. If marketing tracking is added later, CONXA should update this policy before that tracking is enabled.',
            ],
          },
        ],
      },
      {
        id: 'managing-cookies',
        title: 'Managing cookies',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'You can block or delete cookies through your browser settings. Blocking essential cookies may prevent sign-in, dashboard access, organization switching, payment checkout, or security controls from working correctly.',
              'Third-party providers may provide their own controls for cookies or browser storage used in authentication, checkout, or support tools.',
            ],
          },
        ],
      },
      {
        id: 'runtime-storage',
        title: 'Browser storage used by runs is different',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'This Cookie Policy is about the CONXA website and cloud dashboard. It is not the same as target-application browser session storage used by the Conxa app. Target-application browser sessions are local workflow state and are handled under the privacy and security docs.',
            ],
          },
        ],
      },
    ],
    relatedSlugs: ['privacy', 'security', 'runtime'],
  },
  {
    slug: 'billing',
    category: 'billing',
    title: 'Billing And Refund Policy',
    eyebrow: 'Billing',
    description:
      'Plans, visible meters, checkout behavior, cancellations, refunds, failed payments, and enterprise billing defaults.',
    lastUpdated: UPDATED,
    readingTime: '9 min read',
    summary: [
      'Five plans: Trial, Office, Company, Business and Enterprise. Each has visible limits for computers, builds and AI credits. Runs are unlimited while the plan is on. Business and Enterprise can use the company’s own AI for building and for running.',
      'Self-serve checkout uses Cashfree. Enterprise customers can use custom procurement and written order forms.',
      'Refunds are reviewed case by case unless mandatory law or a signed agreement requires a different result.',
    ],
    sections: [
      {
        id: 'plans',
        title: 'Plans',
        blocks: [
          {
            type: 'table',
            columns: ['Plan', 'Typical fit', 'Commercial model'],
            rows: [
              [
                'Trial',
                'A 14-day trial to prove the product works before bringing it to the office.',
                'No paid subscription required.',
              ],
              [
                'Office',
                'A small office automating its own repetitive browser work: 15 computers, 50 builds and 5M AI credits a month.',
                'Monthly or yearly self-serve subscription where checkout is available.',
              ],
              [
                'Company',
                'A larger firm with many teams: 50 computers, 200 builds and 25M AI credits a month.',
                'Monthly or yearly self-serve subscription where checkout is available.',
              ],
              [
                'Business',
                'A company wanting its own AI and data privacy: 150 computers, 500 builds and 75M AI credits a month.',
                'Monthly or yearly self-serve subscription where checkout is available.',
              ],
              [
                'Enterprise',
                'A large company with custom needs: 500 computers, 1,000 builds and 150M AI credits a month, from ₹99,999.',
                'Custom annual or contract terms.',
              ],
            ],
          },
        ],
      },
      {
        id: 'visible-meters',
        title: 'Visible usage meters',
        blocks: [
          {
            type: 'bullets',
            items: [
              'Computers: laptops or desktops signed in during the last 30 days. When all places are used, new computers wait; existing ones keep working.',
              'Builds: monthly fresh workflow compiles.',
              'AI credits: a monthly allowance used by questions, workflow edits, repairs, chat and reading a spreadsheet when the workspace uses Conxa’s AI. Your admin can set limits per person and per app. Jobs set to the company’s own AI do not use credits.',
            ],
          },
          {
            type: 'paragraphs',
            items: [
              'Local workflow creation, local workflow recording, deterministic edits, reorder/delete/input edits, validation edits, sign-off, and test runs before quota-gated cloud actions are not intended to be billed as separate public meters.',
            ],
          },
        ],
      },
      {
        id: 'checkout',
        title: 'Checkout and payment processing',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Self-serve paid plans use Cashfree checkout or another payment provider. The checkout provider may collect payment details, fraud signals, billing identifiers, tax information, and transaction metadata under its own terms and privacy policy.',
              'A paid subscription is active only after payment authorization and CONXA-side verification succeed. If checkout is unavailable, the dashboard may show plan and meter information while paid plan activation remains disabled.',
            ],
          },
        ],
      },
      {
        id: 'billing-periods',
        title: 'Billing periods and plan changes',
        blocks: [
          {
            type: 'bullets',
            items: [
              'Monthly meters reset on the billing cycle shown in the dashboard.',
              'Upgrades may unlock higher limits after payment verification or enterprise provisioning.',
              'Downgrades may take effect at the next renewal, immediately, or by support action depending on the checkout provider and current implementation.',
              'Enterprise changes are governed by the signed order form or procurement process.',
            ],
          },
        ],
      },
      {
        id: 'refunds',
        title: 'Refunds',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Refunds are reviewed case by case. CONXA may consider whether the subscription was recently purchased, whether material paid functionality was unavailable, whether usage occurred, whether a duplicate payment was made, and whether applicable law requires a refund.',
              'Unless a signed agreement or mandatory law says otherwise, subscription charges are not automatically refundable simply because a workflow did not compile, a target application changed, a customer did not use the service, or an integration decision changed after purchase.',
            ],
          },
        ],
      },
      {
        id: 'failed-payments',
        title: 'Failed payments and non-payment',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'If a payment fails, CONXA or the payment provider may retry the charge, ask for a new payment method, restrict paid features, downgrade the plan, suspend submitting workflows, or terminate access after notice where practical.',
              'Computers may continue to hold workflows they already received, but new releases, dashboard access, compile assistance, and sign-in sync may be restricted when a workspace is unpaid or suspended.',
            ],
          },
        ],
      },
      {
        id: 'taxes',
        title: 'Taxes and invoices',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Prices shown in the product may exclude taxes, levies, bank charges, currency conversion fees, and payment provider fees unless the checkout screen or order form states otherwise. Enterprise invoices should be handled through the agreed procurement process.',
            ],
          },
        ],
      },
      {
        id: 'billing-support',
        title: 'Billing support',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              `For billing, refund, failed payment, or enterprise procurement questions, contact ${SUPPORT_EMAIL} or call ${SUPPORT_PHONE_DISPLAY}.`,
            ],
          },
        ],
      },
    ],
    relatedSlugs: ['terms', 'support', 'privacy'],
  },
  {
    slug: 'acceptable-use',
    category: 'legal',
    title: 'Acceptable Use Policy',
    eyebrow: 'Legal',
    description:
      'Rules for safe, lawful, and authorized use of CONXA workflow recording, the Conxa app, the local engine, and cloud services.',
    lastUpdated: LAST_UPDATED,
    readingTime: '7 min read',
    summary: [
      'Use CONXA only for workflows and systems you are authorized to operate.',
      'Do not submit workflows containing credentials, malware, or intentionally harmful automation.',
      'Do not bypass plan, security, workspace, or target-application controls.',
    ],
    sections: [
      {
        id: 'authorized-use',
        title: 'Authorized use only',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'You may use CONXA only for workflows, websites, products, accounts, and data that you are authorized to access and automate. Authorization must come from your organization, the target system owner, your customer agreement, or applicable law.',
            ],
          },
        ],
      },
      {
        id: 'prohibited',
        title: 'Prohibited activity',
        blocks: [
          {
            type: 'bullets',
            items: [
              'Credential theft, phishing, session hijacking, account takeover, spam, scraping where prohibited, or unauthorized account creation.',
              'Packaging passwords, API keys, browser storageState files, session cookies, malware, droppers, or intentionally harmful scripts.',
              'Automating regulated, high-risk, or safety-critical workflows without required human review, approvals, records, and legal authority.',
              'Bypassing rate limits, plan limits, security checks, workspace isolation, target-application restrictions, or payment controls.',
              'Using CONXA to harass, surveil, discriminate, defraud, impersonate, or violate privacy rights.',
              'Testing vulnerabilities or running load tests against CONXA without written authorization.',
            ],
          },
        ],
      },
      {
        id: 'customer-responsibility',
        title: 'Customer responsibility',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Customers are responsible for reviewing compiled workflows before release, releasing them only to authorized people, and ensuring that people who run a workflow understand what it will do before they run it.',
              'Customers must maintain appropriate access controls in the target application. CONXA cannot determine whether a particular end user should be allowed to perform a business action inside the customer product.',
            ],
          },
        ],
      },
      {
        id: 'enforcement',
        title: 'Enforcement',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'CONXA may investigate suspected misuse and may suspend accounts, revoke sign-in sync, restrict releases, remove content, contact workspace admins, or terminate service where misuse creates legal, security, operational, or reputational risk.',
            ],
          },
        ],
      },
      {
        id: 'report-abuse',
        title: 'Report abuse',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              `Report suspected abuse to ${SUPPORT_EMAIL}. Include the workspace, workflow name, timestamps, and a concise description of the concern.`,
            ],
          },
        ],
      },
    ],
    relatedSlugs: ['terms', 'security', 'support'],
  },
  {
    slug: 'data-processing',
    category: 'legal',
    title: 'Data Processing',
    eyebrow: 'Legal',
    description:
      'Plain-language explanation of customer and CONXA data roles, subprocessors, local-only data, deletion requests, and enterprise DPA expectations.',
    lastUpdated: UPDATED,
    readingTime: '10 min read',
    summary: [
      'Customers usually control the workflows they record, publish, and distribute.',
      'CONXA processes account, workspace, package, billing, telemetry, support, and compile-time data to provide the service.',
      'A signed data processing addendum should control enterprise-specific roles, subprocessors, transfers, audits, and retention.',
    ],
    sections: [
      {
        id: 'roles',
        title: 'Data roles',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'In many business use cases, the customer decides what workflows to record, what target application is used, who is allowed to run them, and what data is processed during execution. For that customer-controlled workflow data, the customer is typically the primary decision-maker.',
              'CONXA makes independent decisions for account administration, billing records, fraud prevention, service security, product analytics, support operations, and legal compliance. For those areas, CONXA may act as an independent controller or equivalent role depending on applicable law.',
            ],
          },
        ],
      },
      {
        id: 'processing-activities',
        title: 'Processing activities',
        blocks: [
          {
            type: 'table',
            columns: ['Activity', 'Data involved', 'Purpose'],
            rows: [
              [
                'Account access',
                'User identity, workspace role, session metadata.',
                'Authenticate users and secure dashboard access.',
              ],
              [
                'Compilation',
                'A copy of the recording video, workflow metadata, screenshots, page signals, validation intent, logs.',
                'Create and repair workflows requested by the customer.',
              ],
              [
                'Workflow hosting',
                'Workflow content, workflow versions, groups, approval and release records.',
                'Deliver approved versions to the people they are released to.',
              ],
              [
                'Run reports',
                'Run status, timing, workflow version, the kind of failure and the step that stopped, computer name and user name. Never typed values or text read from a page.',
                'Show product health and support reliability improvements.',
              ],
              [
                'Billing',
                'Plan, payment provider IDs, usage meters, billing periods.',
                'Operate subscriptions and enforce plan limits.',
              ],
            ],
          },
        ],
      },
      {
        id: 'subprocessors',
        title: 'Subprocessors and service providers',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'CONXA uses subprocessors for hosting, identity, payments, email, video analysis, AI models and downloads. The Privacy Policy names each one and what it receives: Render, Vercel, Clerk, Cashfree, Resend, TwelveLabs, OpenRouter, DeepSeek, Z.ai, Anthropic, OpenAI, GitHub, Hugging Face, Microsoft and Google.',
              'Enterprise customers that require a named subprocessor list, notice period, audit terms, cross-border transfer terms, or region-specific controls should capture those requirements in a signed data processing addendum.',
            ],
          },
        ],
      },
      {
        id: 'local-only',
        title: 'Local-only data',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Target-application browser sessions are not normal cloud processing inputs. They are local Conxa app state. Build output excludes auth files and browser storage state.',
              'If a customer voluntarily sends logs, screenshots, or files to support, those materials become support data and may be processed for troubleshooting.',
            ],
          },
        ],
      },
      {
        id: 'deletion',
        title: 'Access, deletion, and return',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'Customers can request access, export, correction, deletion, or return of customer-controlled data through support or through product controls where available. CONXA may retain data where needed for billing, security, legal obligations, backups, dispute resolution, or abuse prevention.',
              'End users whose data belongs to a customer workspace may need to contact that customer first. CONXA may route requests to the workspace owner when the customer controls the relevant data.',
            ],
          },
        ],
      },
      {
        id: 'dpa',
        title: 'Enterprise DPA',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'This page is a public explanation, not a full enterprise data processing addendum. Enterprise customers should use a signed DPA to define controller/processor roles, subprocessors, breach notice, audit rights, retention, cross-border transfers, security exhibits, and deletion assistance.',
            ],
          },
        ],
      },
    ],
    relatedSlugs: ['privacy', 'security', 'terms', 'support'],
    references: [
      {
        label: 'India Digital Personal Data Protection Act, 2023',
        href: 'https://www.indiacode.nic.in/handle/123456789/22037?view_type=browse',
      },
      {
        label: 'ICO right to be informed guidance',
        href: 'https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/the-right-to-be-informed/',
      },
    ],
  },
  {
    slug: 'support',
    category: 'support',
    title: 'Support',
    eyebrow: 'Support',
    description:
      'How to contact CONXA for product help, billing questions, security reports, privacy requests, and enterprise procurement.',
    lastUpdated: LAST_UPDATED,
    readingTime: '5 min read',
    summary: [
      `Email support at ${SUPPORT_EMAIL}.`,
      `For sales or enterprise procurement, call ${SUPPORT_PHONE_DISPLAY} where phone support is available.`,
      'Never send passwords, target-site session files, or production customer data unless a secure support path is agreed first.',
    ],
    sections: [
      {
        id: 'contact',
        title: 'Contact channels',
        blocks: [
          {
            type: 'links',
            items: [
              {
                label: SUPPORT_EMAIL,
                href: `mailto:${SUPPORT_EMAIL}`,
                description:
                  'Use email for product support, privacy requests, billing issues, security reports, and general questions.',
              },
              {
                label: SUPPORT_PHONE_DISPLAY,
                href: `tel:${SUPPORT_PHONE_TEL}`,
                description:
                  'Use phone for enterprise pricing, procurement, onboarding, and time-sensitive commercial questions.',
              },
            ],
          },
        ],
      },
      {
        id: 'what-to-include',
        title: 'What to include',
        blocks: [
          {
            type: 'bullets',
            items: [
              'Workspace name or account email.',
              'Workflow name and version, or app version, if relevant.',
              'Exact error message, timestamp, and what you expected to happen.',
              'Whether the issue affects building, Conxa Cloud, sign-in sync, or running a workflow.',
              'Logs or screenshots that do not contain passwords, cookies, tokens, or confidential customer data.',
            ],
          },
        ],
      },
      {
        id: 'security-reports',
        title: 'Security reports',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'For suspected security issues, include concise reproduction steps, affected route or workflow, impact, and whether tokens or workflows may have been exposed. Do not run intrusive testing against CONXA systems without written authorization.',
            ],
          },
        ],
      },
      {
        id: 'privacy-requests',
        title: 'Privacy requests',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'For data access, correction, deletion, or complaint requests, include the account email and workspace context. CONXA may verify identity and authority before acting on the request.',
            ],
          },
        ],
      },
      {
        id: 'billing-help',
        title: 'Billing help',
        blocks: [
          {
            type: 'paragraphs',
            items: [
              'For failed payment, duplicate charge, refund review, invoice, or enterprise procurement questions, include payment provider identifiers if available, plan tier, workspace name, and the relevant billing period.',
            ],
          },
        ],
      },
    ],
    relatedSlugs: ['billing', 'privacy', 'security', 'terms'],
  },
] as const satisfies readonly PublicDocPage[]

export const publicDocCategories = [
  {
    id: 'product',
    title: 'Product docs',
    description:
      'How Conxa works: building, approval, release, and runs on your own computer.',
    slugs: ['platform', 'build-studio', 'build-studio-guide', 'cloud', 'runtime'],
  },
  {
    id: 'trust',
    title: 'Trust and security',
    description:
      'Security boundaries, local execution guarantees, token handling, and support expectations.',
    slugs: ['security'],
  },
  {
    id: 'legal',
    title: 'Legal',
    description:
      'Customer-facing policies for privacy, terms, cookies, acceptable use, and data processing.',
    slugs: ['privacy', 'terms', 'cookies', 'acceptable-use', 'data-processing'],
  },
  {
    id: 'billing',
    title: 'Billing',
    description:
      'Plan structure, visible meters, payment processing, refund handling, and enterprise billing.',
    slugs: ['billing'],
  },
  {
    id: 'support',
    title: 'Support',
    description:
      'How to contact CONXA for help, billing, privacy, security, and procurement.',
    slugs: ['support'],
  },
] as const satisfies readonly PublicDocCategory[]

export const publicDocSlugs = publicDocs.map((doc) => doc.slug)

export function getPublicDoc(slug: string): PublicDocPage | undefined {
  return publicDocs.find((doc) => doc.slug === slug)
}

export function getPublicDocsByCategory(category: PublicDocCategory): PublicDocPage[] {
  const docs: PublicDocPage[] = []

  for (const slug of category.slugs) {
    const doc = getPublicDoc(slug)
    if (doc) docs.push(doc)
  }

  return docs
}
