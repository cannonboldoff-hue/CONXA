"use strict";
// desktop_notify.js — tell the person at this computer that something nobody was watching has stopped.
// Windows and Mac only. The words are passed as data (environment / argv), never built into a script.

const { spawn } = require("child_process");

// A toast, not a balloon tip: it stays in the Windows notification list for someone who was away or had Do not
// disturb on (T-BUG-52). The sender is Conxa's own app id (electron-builder.yml appId), registered for this user.
const APP_ID = "ai.conxa.build-studio";
const WINDOWS_SCRIPT = [
  `$id = '${APP_ID}'`,
  "$key = \"HKCU:\\Software\\Classes\\AppUserModelId\\$id\"",
  "if (-not (Test-Path $key)) { New-Item $key -Force | Out-Null; New-ItemProperty $key DisplayName -Value 'Conxa' | Out-Null }",
  "[Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime] | Out-Null",
  "$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)",
  "$text = $xml.GetElementsByTagName('text')",
  "$text.Item(0).AppendChild($xml.CreateTextNode($env:CONXA_NOTE_TITLE)) | Out-Null",
  "$text.Item(1).AppendChild($xml.CreateTextNode($env:CONXA_NOTE_BODY)) | Out-Null",
  "[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($id).Show([Windows.UI.Notifications.ToastNotification]::new($xml))",
].join("; ");

const MAC_SCRIPT = ["on run argv", "display notification (item 1 of argv) with title (item 2 of argv)", "end run"];

function notifyCommand(platform, title, body) {
  if (platform === "win32") {
    return { command: "powershell.exe", args: ["-NoProfile", "-WindowStyle", "Hidden", "-Command", WINDOWS_SCRIPT],
      env: { CONXA_NOTE_TITLE: title, CONXA_NOTE_BODY: body } };
  }
  if (platform === "darwin") {
    return { command: "osascript", args: [...MAC_SCRIPT.flatMap((line) => ["-e", line]), body, title], env: {} };
  }
  return null;
}

function scheduledFailureNote(schedule) {
  return { title: "Conxa", body: `The scheduled workflow "${schedule.slug}" did not finish. Open Conxa to see what happened.` };
}

function scheduledWaitingNote(schedule) {
  return { title: "Conxa", body: `The scheduled workflow "${schedule.slug}" is waiting for you to sign in. Open Conxa to carry on.` };
}

function scheduledMissedNote(schedule, times) {
  const count = times === 1 ? "once" : `${times} times`;
  return { title: "Conxa", body: `The scheduled workflow "${schedule.slug}" was missed ${count} while this computer could not run it.` };
}

// Best effort: a notification that cannot be shown must never disturb the scheduler.
function notify({ title, body }, log = () => {}) {
  const cmd = notifyCommand(process.platform, title, body);
  if (!cmd) return;
  try {
    const child = spawn(cmd.command, cmd.args, { env: { ...process.env, ...cmd.env }, stdio: "ignore", windowsHide: true });
    child.on("error", (e) => log("warn", "notify_failed", { error: e.message }));
    child.unref();
  } catch (e) {
    log("warn", "notify_failed", { error: e.message });
  }
}

module.exports = { notifyCommand, scheduledFailureNote, scheduledMissedNote, scheduledWaitingNote, notify };
