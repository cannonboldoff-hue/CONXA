// A run that met an app's login wall marks it expired; that mark beats a probe that says
// "signed in", and holds only until the saved session file is rewritten by a fresh sign-in.
"use strict";

const test = require("node:test");
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

test("expired mark holds until the session file changes", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "conxa-expired-"));
  const cache = require("../../app/sign_in/auth_cache")(dir);
  const file = path.join(dir, "ws__google_state.json");
  fs.writeFileSync(file, "{}");
  cache.writeValidationCache("ws__google", file);

  assert.strictEqual(cache.isMarkedExpired("ws__google"), false);
  cache.markExpired("ws__google");
  assert.strictEqual(cache.isMarkedExpired("ws__google"), true);
  assert.strictEqual(cache.readValidationCache("ws__google", file), 0, "marking drops the validation stamp");

  const later = new Date(Date.now() + 5000);
  fs.utimesSync(file, later, later); // a fresh sign-in rewrites the file
  assert.strictEqual(cache.isMarkedExpired("ws__google"), false);
});
