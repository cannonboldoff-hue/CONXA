"use strict";
// desktop_notify.js — tell the person at this computer that something nobody was watching has stopped.
// Windows and Mac only. The words are passed as data (environment / argv), never built into a script.

const { spawn } = require("child_process");

const WINDOWS_SCRIPT = [
  "Add-Type -AssemblyName System.Windows.Forms,System.Drawing",
  "$n = New-Object System.Windows.Forms.NotifyIcon",
  "$n.Icon = [System.Drawing.SystemIcons]::Warning",
  "$n.Visible = $true",
  "$n.ShowBalloonTip(10000, $env:CONXA_NOTE_TITLE, $env:CONXA_NOTE_BODY, 'Warning')",
  "Start-Sleep -Seconds 10",
  "$n.Dispose()",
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
