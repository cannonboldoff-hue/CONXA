# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**The Build Installer page is gone from Build Studio — 2026-12-04**
The studio had a separate page for building customer installers, but installers are now built by Conxa itself from the dashboard. The page and its menu entry have been removed so there is no second place to do the same thing. Nothing else in the studio changed.
— 2026-12-04

**You can build a customer installer before publishing anything — 2026-12-04**
The Installers page used to refuse to build until at least one workflow had been published, and showed a yellow warning about it. That warning and the rule behind it are gone. Conxa now sets up the connection the installer needs when you press the build button, and your workflows reach customers' computers later when you publish them.
— 2026-12-04

**Signing in no longer counts as done while a site still wants your code — 2026-12-04**
Some sites, like ServiceNow, email you a code after your password. If you clicked Done on that code page, the studio wrongly said you were signed in and remembered the code page as your home page. Now it looks at the page you are actually on: if it is still asking for a code, it tells you to type the code first, saves nothing, and keeps the window open. While you sign in, the row also shows a still key instead of a spinning circle, with a note to type any code the site sends you, so it no longer looks stuck loading.
— 2026-12-04

**A plain way to fix "Conxa can't check this sign-in" — 2026-12-04**
When the studio could not check a sign-in by itself, it told you to "set a success URL" with no button to do it. The note now says what is missing in everyday words and has a "Sign in again" button, so the studio can learn the page you land on. That now also works for sites like Salesforce, where signing in takes you to a different web address than the sign-in page. People who prefer to type the page address can still do it from a link next to the note.
— 2026-12-04

**Signing in is only done once your app has really opened — 2026-12-04**
Clicking Done used to count as signed in unless the studio spotted a code page it knew, so other in-between pages, or a page in another language, could slip through. Now the studio needs proof from the page you are on: it must have stopped moving, show no password or code boxes, and look like an opened app rather than a short screen asking you for something. If not, it asks you to finish the step the site is showing, such as a code, a robot check, terms to accept or a request to approve on your phone, and saves nothing. While it checks, the row now says it can take up to a minute, so a slow site no longer looks stuck. A sign-in that bounced between pages for a while also no longer fills its saved details with hundreds of repeated entries.
— 2026-12-04
