// Checks the login screen in front of /ai-adoption-insights/ (middleware.js).
// Run: npm run test:login
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.AAI_USERNAME = "test-user";
process.env.AAI_PASSWORD = "test&pass";
const { default: middleware } = await import("../middleware.js");

const BASE = "https://example.test/ai-adoption-insights";
const login = (username, password) =>
  middleware(new Request(`${BASE}/login`, { method: "POST", body: new URLSearchParams({ username, password }) }));

test("signed-out visitors get the login screen, not the dashboard", async () => {
  const res = await middleware(new Request(`${BASE}/`));
  assert.equal(res.status, 401);
  assert.match(await res.text(), /Sign in/);
});

test("signed-out requests for files are refused", async () => {
  const res = await middleware(new Request(`${BASE}/data/widget.json`));
  assert.equal(res.status, 401);
});

test("wrong password is rejected", async () => {
  const res = await login("test-user", "nope");
  assert.equal(res.status, 401);
  assert.match(await res.text(), /isn't right/);
  assert.equal(res.headers.get("set-cookie"), null);
});

test("right credentials set a cookie that lets the visitor through", async () => {
  const res = await login("test-user", "test&pass");
  assert.equal(res.status, 303);
  const cookie = res.headers.get("set-cookie").split(";")[0];
  const page = await middleware(new Request(`${BASE}/`, { headers: { cookie } }));
  assert.equal(page, undefined); // undefined = carry on to the real page
  const file = await middleware(new Request(`${BASE}/data/widget.json`, { headers: { cookie } }));
  assert.equal(file, undefined);
});

test("the sign-in cookie ends with the browser, and the tab gets a one-off mark", async () => {
  const res = await login("test-user", "test&pass");
  const [session, fresh] = res.headers.getSetCookie();
  assert.match(session, /^aai_session=/);
  assert.doesNotMatch(session, /Max-Age|Expires/i);
  assert.match(fresh, /^aai_fresh=1;.*Max-Age=60/);
});

test("logout clears both cookies", async () => {
  const res = await middleware(new Request(`${BASE}/logout`));
  assert.equal(res.status, 303);
  const cookies = res.headers.getSetCookie();
  assert.ok(cookies.every((c) => /Max-Age=0/.test(c)) && cookies.length === 2);
});

test("tampered or expired cookies are rejected", async () => {
  const forged = `aai_session=${Date.now() + 1e9}.deadbeef`;
  assert.equal((await middleware(new Request(`${BASE}/`, { headers: { cookie: forged } }))).status, 401);
  const res = await login("test-user", "test&pass");
  const [, sig] = res.headers.get("set-cookie").split(";")[0].split(".");
  const stretched = `aai_session=${Date.now() + 1e10}.${sig}`;
  assert.equal((await middleware(new Request(`${BASE}/`, { headers: { cookie: stretched } }))).status, 401);
});

test("nobody can sign in when the credentials aren't configured", async () => {
  const saved = process.env.AAI_PASSWORD;
  delete process.env.AAI_PASSWORD;
  try {
    const res = await login("test-user", "test&pass");
    assert.equal(res.status, 401);
  } finally {
    process.env.AAI_PASSWORD = saved;
  }
});
