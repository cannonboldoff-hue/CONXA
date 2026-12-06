"use strict";

// Two sign-in buckets per computer and workspace: "chat" (every normal run) and "builder" (a Build Studio test
// run). A bucket is ONE saved-sign-in file holding every app's cookies, so Google signed in once serves every app.
// Files: `${workspace}__chat_state.json` and `${workspace}__builder_state.json` (and their `_raw_state` twins).
//
// What is still per app is only bookkeeping (the validation stamp, the "met a login wall" mark, the landing
// hint), keyed `${workspace}__${bucket}__${appId}`; fileKeyOf maps such a key to the file that holds its cookies.

const bucketOf = (bucket) => (bucket === "builder" ? "builder" : "chat");

const bucketFileKey = (workspace_id, bucket) => `${workspace_id}__${bucketOf(bucket)}`;

const appKey = (workspace_id, appId, bucket) => `${workspace_id}__${bucketOf(bucket)}__${appId}`;

// "ws__chat__app" -> "ws__chat". Any other key (a bucket's own key, or a bare workspace id) is its own file.
function fileKeyOf(key) {
  const m = /^(.+?)__(chat|builder)__.+$/.exec(String(key));
  return m ? `${m[1]}__${m[2]}` : String(key);
}

// True for "ws__chat" / "ws__builder": the key of a bucket file itself.
const isBucketFileKey = (key) => /__(chat|builder)$/.test(String(key));

module.exports = { bucketOf, bucketFileKey, appKey, fileKeyOf, isBucketFileKey };
