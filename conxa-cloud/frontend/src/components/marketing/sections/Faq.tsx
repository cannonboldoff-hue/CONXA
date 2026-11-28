import { SectionHeader } from '../primitives/SectionHeader'
import { Reveal } from '../primitives/Reveal'

const QA = [
  {
    q: 'Where do our logins live?',
    a: 'On your own computer, saved in encrypted form. They are never uploaded to Conxa and never put into a published workflow.',
  },
  {
    q: 'Do you run our workflows in your cloud?',
    a: 'No. Workflows run on your own computer. Conxa Cloud stores, versions and delivers them, and receives reports about each run.',
  },
  {
    q: 'What leaves my computer?',
    a: 'While you set a task up: a copy of your recording video (with password boxes blurred) goes through Conxa to an AI service that studies the video, and details of each page, including some screenshots, go to AI models. While it runs: whether each step worked and how long it took, plus your computer name and user name. Your saved logins never leave. The privacy policy names the companies involved.',
  },
  {
    q: "What happens when the software's screen changes?",
    a: 'Small things such as slow pages, cookie banners and scrolling are handled automatically. If a button has been renamed and moved, your AI assistant picks it and Conxa checks the pick. If it still is not sure, it stops and says why. Scheduled runs have no assistant to ask, so they stop sooner.',
  },
  {
    q: 'Do we need engineers to create a workflow?',
    a: 'No. You do the task once in a browser while Conxa records, then answer a few questions. Technical users can open any step and change it.',
  },
  {
    q: 'What software does it work with?',
    a: 'Websites you use in a browser. Not desktop programs, remote desktops, drawing canvases or drag-and-drop.',
  },
  {
    q: 'Why not just build an API for the system we need to connect to?',
    a: 'For the one system you own, that is often the right call. It does not help with the other systems in the process that you do not control, or with a task too small to ever get its own project.',
  },
  {
    q: 'What about one-time codes and "I\'m not a robot" checks?',
    a: 'You sign in yourself, so a code at sign-in is fine. If a code or a robot check appears in the middle of a task, a person has to step in.',
  },
  {
    q: 'How is this different from asking my AI to use the browser?',
    a: 'An AI using the browser on its own works out every click as it goes, so each time can turn out differently. Conxa repeats the steps you recorded, and asks the AI for help only when something on the page has changed.',
  },
  {
    q: 'What platforms are supported?',
    a: 'Windows only. There is no Mac or Linux version.',
  },
  {
    q: 'How does pricing work?',
    a: 'You pay to build and publish workflows. Conxa does not charge per run. After a trial ends you cannot build or publish more, but installed workflows keep running.',
  },
  {
    q: "What if Conxa's cloud goes down?",
    a: 'Installed workflows keep running. Updates wait until the cloud is back.',
  },
  {
    q: 'Do you have security certifications or company sign-in?',
    a: 'Not yet. We have no certifications such as SOC 2 or ISO 27001 today, and there is no SAML single sign-on for the Conxa dashboard.',
  },
]

export function Faq() {
  return (
    <section id="faq" className="relative scroll-mt-20 bg-[#0b0f14] px-6 py-28">
      <div className="mx-auto max-w-3xl">
        <SectionHeader headline="Before you ask." sub="The questions teams ask before a walkthrough." />

        <div className="mt-14 flex flex-col gap-3">
          {QA.map((item, i) => (
            <Reveal key={item.q} delay={Math.min(i * 0.04, 0.2)} direction="none">
              <details
                open={i === 0}
                className="group rounded-2xl border border-white/6 bg-[#0f1620] transition-colors open:border-white/12"
              >
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 px-6 py-4 text-sm font-medium text-[#f4f5f7] [&::-webkit-details-marker]:hidden">
                  {item.q}
                  <svg
                    className="h-4 w-4 shrink-0 text-[#6b7280] transition-transform group-open:rotate-45"
                    viewBox="0 0 16 16"
                    fill="none"
                    aria-hidden
                  >
                    <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </summary>
                <p className="px-6 pb-5 text-sm leading-relaxed text-[#9ba3af]">{item.a}</p>
              </details>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}
