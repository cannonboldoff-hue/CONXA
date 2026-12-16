// signInViewProbe in a real page: what counts as "a way to sign in is on screen" (EZ-09).
const test = require("node:test");
const assert = require("node:assert");
const { chromium } = require("playwright");
const { signInViewProbe } = require("../../app/page_scripts");

const CASES = [
  ["", "empty"],
  ["<div>Loading</div>", "text"],
  ['<a href="#">Reports</a><button>Sign out</button><a href="#">Login history</a>', "app"],
  ['<input type="password">', "sign_in"],
  ['<input autocomplete="username webauthn"><button>Next</button>', "sign_in"],
  ["<button>Log In</button>", "sign_in"],
  ['<button>Sign out</button><button>Continue with Google</button>', "app"],
  ['<button style="display:none">Sign out</button><button>Sign in</button>', "sign_in"],
  ['<button>Sign out</button><input type="password">', "sign_in"],
  ["<button>Sign in with Google</button>", "sign_in"],
  ['<a href="#">Reports</a><input type="password" style="display:none">', "app"],
  ['<div id="h"></div><script>document.getElementById("h").attachShadow({mode:"open"}).innerHTML="<button>Log in</button>"</script>', "sign_in"],
];

test("signInViewProbe tells a sign-in from an app and from a page not drawn yet", async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    for (const [html, want] of CASES) {
      await page.setContent(html);
      assert.strictEqual(await page.evaluate(signInViewProbe), want, html);
    }
  } finally {
    await browser.close();
  }
});
