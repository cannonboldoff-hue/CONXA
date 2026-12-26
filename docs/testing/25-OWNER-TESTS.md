# Your two tests: a clean computer and a second computer

You run these yourself on your friend's laptop, after the fixes are done, pushed and released. Do not start before I tell you the new version is live, or you will test the old one.

Time needed: about 2 hours.

## Before you start

- [ ] Your friend's laptop: Windows, ordinary (8 GB memory is ideal), Conxa never installed. Make a **new Windows user** on it, so your friend's own files and sign-ins are not touched.
- [ ] Your own computer, for the admin website.
- [ ] A **staff email** that is not your admin email. One email cannot be both admin and employee.
- [ ] Use test accounts and made-up data only. Do not type your real passwords into your friend's laptop.

Write down for every step: **PASS** or **FAIL**, what you saw, and a screenshot if it failed. Also note any pause longer than 30 seconds.

## Test 1: clean computer

Let your friend do it if they are not a programmer. Do not help. If they need help, that is a FAIL; write down where.

| # | Do this | It passes when |
|---|---|---|
| 1 | Download Conxa for Windows from the website and install it | It installs. If Windows shows a warning ("Windows protected your PC"), note whether your friend could get past it alone |
| 2 | Open Conxa and sign in with the staff email (add that person first, as admin, and allow them to build) | They get in without help |
| 3 | Record a task: download the daily NAV file from the AMFI website (`amfiindia.com`, "NAV", the complete report). Answer Conxa's questions, test, send for approval | No technical words block them |
| 4 | Release it as admin, then run it on the friend's laptop **while they use another app** (type in Notepad, watch a video) | The file downloads and is the real one (open it and check today's data). Conxa never takes the mouse or jumps in front |
| 5 | Run it two more times | Same result each time |

## Test 2: second computer

Now the friend's laptop is the second computer. Your own computer records and you are the admin.

| # | Do this | It passes when |
|---|---|---|
| 1 | On your computer, record a small task, approve it, and release it to a group the staff person is in (version 1) | It appears on the friend's laptop after they open Conxa, and runs |
| 2 | Change the workflow (one small visible difference), approve and release version 2 | The friend's laptop gets version 2 |
| 3 | On the website, **roll back** to version 1 | The friend's laptop goes back to version 1. Run it and check it behaves like version 1 |
| 4 | Turn the friend's laptop internet off, open Conxa, run the workflow | It runs or says plainly why it cannot. It must not quietly run the version you rolled back |
| 5 | Turn the internet on. As admin, **remove the person** from the company | Their workflows disappear from the friend's laptop at the next sync |
| 6 | On your computer, schedule the NAV download a few minutes ahead, then close the lid | It either runs, or tells you clearly that it did not |

## After you finish

- [ ] Remove the staff person, sign out of Conxa on the friend's laptop and delete the new Windows user.
- [ ] Delete the test workflows you do not want to keep.
- [ ] Tell me the PASS/FAIL list and what went wrong. Any **wrong result** (a wrong file, a wrong value, something done twice) stops the pilot until it is fixed.

I will check the other part of this run myself: that only audit information reached the cloud, and that no passwords, cookies or video are inside the released workflow.
