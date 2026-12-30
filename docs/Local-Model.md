# How Conxa uses a local model

A **model** is a file that has learned to recognise patterns in text. A **local** model runs on the person's own
computer, so the text it reads is not sent anywhere.

Conxa ships one small model inside the app. It reads what a person types in Chat and picks out the parts that matter.
It does not write replies and it does not drive the browser.

## What it does

| Job | Example | The model's part |
|---|---|---|
| Find the workflow | "pay invoice 4411 for 250" | Finds the words that name the task; code matches them to a saved workflow |
| Fill the boxes | the same message | Picks out "4411" and "250", exactly as typed |
| Suggest a column | a list with a column called "Ref" | Suggests which column fills "invoice number" |

A column suggestion is asked only when code cannot match the column itself. It looks at the column names and the first
row, password columns included. It is often wrong, so the person must say yes before anything is checked or run.

## What it does not do

Code does these, not the model:

- reads dates and times for schedules ("every Monday at 8")
- splits "do A, then B"
- answers "did it run?" and "show my workflows"
- reads passwords, only when written plainly ("password Hunter@2"); otherwise the form asks
- writes every sentence the person reads

It also takes no part in recording, building or running workflows.

## How a message is handled

1. The person types a message.
2. The model finds the workflow words and the values.
3. Code checks them: a real workflow, real box names, a valid timetable.
4. Conxa shows the filled form.
5. The person presses Run.

"Auto approve" can press Run for the person, but only when every word of the message was accounted for, no other
workflow fits, and every step of the workflow can be undone. It never creates a schedule, and it
never uploads an attached spreadsheet or uses a password from the message without the person's press.

## Why it is local

- **Privacy:** the typed message stays on the computer.
- **Cost:** chat messages cost nothing.
- **Offline:** chat works with no internet.

## Attached files are different

The local model cannot read an attached image, PDF or text file. Those go to the company's chosen AI, or Conxa's, and
only after "Read these files" or the "Auto approve" switch.

## Technical details

| Item | Value |
|---|---|
| Model | cut-down GLiNER2 (Apache 2.0), 8-bit ONNX, about 61 MB |
| Engine | `onnxruntime` on the processor only, 2 threads; no graphics card needed |
| Speed and memory | about 4 s to load on the first message, then under 1 s; about 130 MB of memory |
| Files | `conxa-builder/python/conxa_compile/running/small_model/` |
| Code | `conxa-builder/python/conxa_compile/running/chat_model.py` |
| Callers | `handlers/run_chat_flow.py` (chat), `handlers/lists_schedules.py` (columns) |

More: [TRD §14.12 and §14.13](trd/14-ai-and-running.md).

## The older downloadable model

`conxa-builder/python/services/local_ai.py` holds a second, larger local model (Qwen3 1.7B on llama.cpp) for
computers with 12 GB of memory or more. **Chat no longer uses it, and nothing now triggers its download.** The admin
website still shows the switch "Answer chat on each computer", with text saying a model is downloaded. The only effect
left: with that switch on and the fallback set to "Don't offer chat there", attached files are not read.
