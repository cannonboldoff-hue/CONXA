# Fix Log

> Rotated daily into `docs/archive/fix-log/` — see [INDEX.md](docs/archive/fix-log/INDEX.md) for older entries.

**Chat no longer offers the opposite of what you asked — 2026-12-30**
Typing "cancel invoice 4411" could offer the workflow that creates an invoice. When you ask to cancel, delete, approve or close something, Chat now only offers a workflow that does that, and otherwise says it did not catch it.
— 2026-12-30

**Chat keeps working in the next version people install — 2026-12-30**
Chat reads your message with a ready-made part that other people make. A new version of that part came out, and with it Chat stopped on every message. The next version of Conxa would have picked it up by itself. Conxa now stays on the version that works.
— 2026-12-30

**The harder-task test instructions are clearer and no longer use a payment site — 2026-12-30**
The first version leaned on a payment service and asked for some things Conxa is known not to do. The instructions now use HubSpot instead, so no test makes a payment. They also separate a wrong result, which must be fixed, from a safe stop, which is only written down. Nothing has been tested yet.
— 2026-12-30

**Instructions for testing harder tasks are written — 2026-12-30**
Conxa had been tried on easy and medium tasks, but there was no plan for harder ones, such as tasks across two websites or ones where a person must step in. A ready-to-use set of instructions now covers 18 such cases. Nothing has been tested yet.
— 2026-12-30

**The research folder was tidied — 2026-12-30**
Old plans and reports that described Conxa as it was months ago sat beside useful research, which made it easy to trust the wrong page. They are removed, and what is left is grouped by subject with a short guide. Nothing you see in Conxa changes.
— 2026-12-30

**Attached files wait in their chat, and spreadsheets wait for you — 2026-12-30**
Files you attached were lost when you looked at another chat and came back. They now stay with their own chat until you send them or close Conxa. A spreadsheet for a task that uploads a file is no longer sent by itself, because you may have meant it as a list: you see the filled form and press Run.
— 2026-12-30

**Chat names say more and still hide passwords — 2026-12-30**
When a message held a password, Conxa cut most of the chat's name, so many chats looked the same. It now keeps the task's name and, where it is safe, your other words. If it cannot tell which word is the password, it hides more rather than show it.
— 2026-12-30

**A simple page on the reader that runs on your computer — 2026-12-30**
There was no one place that said what Conxa works out on your own computer. A short page now says what the built-in reader does, what it never does, and when a file is sent to an outside AI.
— 2026-12-30

**Passwords typed in chat are now read correctly — 2026-12-30**
A password with symbols was often cut short, or made up when you had not given one, which could lock an account. Conxa now takes it only when you write it plainly, such as "password Hunter@2", and otherwise asks you to type it in the box. It also never runs by itself with a password taken from your message: you see the filled form and press Run. A list from a folder also no longer says every file ran when some did not.
— 2026-12-30

**Files stay with their own chat, and passwords can be typed in chat — 2026-12-30**
An attached file could turn up in a different chat, and some folder files could be uploaded twice. Both are fixed, and Conxa now says which files it left out. You can also give a password in your message; it is kept as plain text on this computer, in your chat history and, for folders, in the folder list, but never in the results file. You can press Show to check it before you run.
— 2026-12-30

**Attaching a folder again no longer uploads the same files twice — 2026-12-30**
Adding one file to a folder and attaching it again would have sent every earlier file a second time, and some file names could make Conxa pick the wrong file. It now leaves out files already run and tells you, and uses each file name exactly as it is.
— 2026-12-30

**Attach a folder and every file in it is done, one after another — 2026-12-30**
Uploading many files meant running the same task by hand for each one. You can now attach a folder in chat and Conxa runs the task once per file, after you say yes. A spreadsheet attached to a task that asks for a file is now simply uploaded, not read as a list.
— 2026-12-30

**A spreadsheet in chat now goes straight to its columns — 2026-12-30**
After attaching a spreadsheet and saying what to do, you often had to press one more button before Conxa looked at it. Now it opens the list and matches the columns right away. Nothing runs until you say yes.
— 2026-12-30

**Conxa now suggests columns it used to leave to you — 2026-12-30**
If your spreadsheet used an unusual column name, such as "Ref" for the invoice number, you had to find it yourself. Conxa now suggests one, working only on your computer, and says it is not sure. Nothing is used until you say yes, because the suggestion can be wrong.
— 2026-12-30

**Our own tests no longer fill your Downloads folder — 2026-12-30**
Each time Conxa was tested, practice result files landed in the real Downloads folder of the computer doing the testing. Dozens had piled up beside real files. The tests now keep their files in a temporary place, and the practice files were removed.
— 2026-12-30

**You no longer have to name a new workflow — 2026-12-30**
Starting a new workflow used to begin with making up a name, before you had even shown the task. Now you just press Start recording, or pick who may run it if you can build in more than one group. Conxa names the workflow once it has watched the task, and you can change that name from the menu at any time.
— 2026-12-30

**Chat now understands you without any outside AI — 2026-12-30**
Typing "pay invoice 4411 for 250" in Chat used to send your message to an AI service to work out what you meant. A small reader that comes with Conxa now does this on your own computer: it finds the workflow and fills in the boxes. It works with no internet, costs nothing, and your message stays with you. If it is not sure which workflow you mean, or part of your message was not used, it waits for you to press Run. Reading files you attach still uses your company's chosen AI.
— 2026-12-30

**Conxa opens when its cloud cannot be reached — 2026-12-30**
With no connection, the app stayed on "Starting Conxa" and never opened, even though the work on your computer needs no internet. It now opens, and the line at the top says that chat still works.
— 2026-12-30

**A browser page that will not open no longer blocks your next run — 2026-12-30**
If the browser started but its page could not open, Conxa kept waiting for that run to finish. The next runs, scheduled ones too, could then wait up to half an hour. Conxa now lets go at once, tells you what went wrong, and the next run starts straight away.
— 2026-12-30

**A small Conxa icon appears by the clock when you have schedules — 2026-12-30**
Conxa has had this icon for a while, but the file for it was left out of the versions people install. It is now included. From the icon you can see what runs next, run a schedule now, or pause all schedules.
— 2026-12-30

**Stopping a run now stops all of it — 2026-12-30**
A step that was cut off by Stop could wake up later and try to repair itself, after the run had ended. It now stays stopped.
— 2026-12-30

**The part of Conxa that runs your workflows was tidied up inside, and behaves as before — 2026-12-30**
The program that runs your workflows had a few very large files, so fixing one thing risked breaking another. They are now split into small parts, each with one job. The same workflows were run before and after in a test copy of the app, and the results, messages and saved files matched. Nothing you do in Conxa works differently, and it starts as fast as before.
— 2026-12-30
