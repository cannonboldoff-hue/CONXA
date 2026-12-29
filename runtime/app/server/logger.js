"use strict";
// The runtime log: one scrubbed JSON line to the log file and to stderr. Loading it takes over process stderr.

const path = require("path");
const fs = require("fs");
const { LOG_FILE } = require("./settings");

// The stderr copy goes through a worker so a parent that never reads stderr cannot freeze this process (stderr_sink.js).
const _stderrSink = require("../stderr_sink").createStderrSink();
require("../stderr_sink").takeOverProcessStderr(_stderrSink); // console.error / Node warnings / dependencies too
// Every line goes through redact.js: no secret-looking address value or secret run input is ever written down.
const _redact = require("../redact");
function log(level, msg, extra = {}) {
  const line = _redact.scrubLine(JSON.stringify({ ts: new Date().toISOString(), level, msg, ...extra })) + "\n";
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 10 * 1024 * 1024)
      fs.renameSync(LOG_FILE, LOG_FILE + ".1");
    fs.appendFileSync(LOG_FILE, line);
  } catch (_) {}
  _stderrSink.write(line);
}

module.exports = { log, _redact };
