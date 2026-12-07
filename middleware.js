// Vercel Routing Middleware: puts a login screen in front of /ai-adoption-insights/.
//
// The username and password are NOT in this repository (it is public). They are read from
// the Vercel project's environment variables AAI_USERNAME and AAI_PASSWORD (see "AI Adoption
// Insights login" in README.md). If either is missing, nobody can sign in.
//
// Signing in sets a signed session cookie: it is dropped when the browser is closed, and
// stops working after SESSION_HOURS even if the browser stays open. Changing AAI_PASSWORD
// signs everyone out.
//
// Closing the tab also signs out: signing in sets a one-minute "aai_fresh" cookie, which a
// small script at the top of src/ai-adoption-insights/index.html turns into a mark for
// that tab only (sessionStorage). A tab without the mark is sent to /logout. If the
// dashboard is re-exported, that script must be put back.

export const config = {
  matcher: ["/ai-adoption-insights", "/ai-adoption-insights/:path*"],
};

const BASE = "/ai-adoption-insights";
const COOKIE = "aai_session";
const SESSION_HOURS = 12;

const enc = new TextEncoder();

async function hmac(key, message) {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Compares two strings without leaking where they differ (both are hashed first).
async function same(a, b) {
  const [x, y] = await Promise.all([hmac("compare", a), hmac("compare", b)]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

function credentials() {
  const user = process.env.AAI_USERNAME;
  const pass = process.env.AAI_PASSWORD;
  return user && pass ? { user, pass } : null;
}

async function makeToken({ user, pass }, expires) {
  return `${expires}.${await hmac(pass, `${user}|${expires}`)}`;
}

async function validToken(token, creds) {
  if (!token || !creds) return false;
  const [expires, sig] = token.split(".");
  if (!/^\d+$/.test(expires || "") || !sig || Number(expires) < Date.now()) return false;
  return same(token, await makeToken(creds, expires));
}

function readCookie(request, name) {
  for (const part of (request.headers.get("cookie") || "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

const NO_STORE = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow" };

function redirect(location, cookies = []) {
  const headers = new Headers({ Location: location, ...NO_STORE });
  for (const c of cookies) headers.append("Set-Cookie", c);
  return new Response(null, { status: 303, headers });
}

export default async function middleware(request) {
  const url = new URL(request.url);
  const path = url.pathname;
  const creds = credentials();

  if (path === `${BASE}/logout` || path === `${BASE}/logout/`) {
    return redirect(`${BASE}/`, [
      `${COOKIE}=; Path=${BASE}; Max-Age=0; HttpOnly; Secure; SameSite=Lax`,
      `aai_fresh=; Path=${BASE}; Max-Age=0; Secure; SameSite=Lax`,
    ]);
  }

  if (request.method === "POST" && (path === `${BASE}/login` || path === `${BASE}/login/`)) {
    let user = "", pass = "";
    try {
      const form = await request.formData();
      user = String(form.get("username") || "");
      pass = String(form.get("password") || "");
    } catch {}
    const userOk = creds ? await same(user, creds.user) : false;
    const passOk = creds ? await same(pass, creds.pass) : false;
    const ok = userOk && passOk;
    if (!ok) return loginPage(creds ? "That username or password isn't right. Please try again." : "Sign-in isn't available right now.", 401);
    const expires = Date.now() + SESSION_HOURS * 3600 * 1000;
    const token = await makeToken(creds, expires);
    return redirect(`${BASE}/`, [
      `${COOKIE}=${token}; Path=${BASE}; HttpOnly; Secure; SameSite=Lax`,
      `aai_fresh=1; Path=${BASE}; Max-Age=60; Secure; SameSite=Lax`,
    ]);
  }

  if (await validToken(readCookie(request, COOKIE), creds)) {
    if (path === `${BASE}/login` || path === `${BASE}/login/`) return redirect(`${BASE}/`);
    return; // signed in: carry on to the page
  }

  // Not signed in. Pages get the login screen; other files (scripts, data, images) are refused.
  const isPage = path === BASE || path.endsWith("/") || path.endsWith(".html") || path.endsWith("/login");
  if (!isPage) return new Response("Sign in required", { status: 401, headers: NO_STORE });
  return loginPage("", 401);
}

function loginPage(error, status) {
  const html = `<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Sign in | AI Adoption Insights | Bluebird Advisory</title>
<link rel="icon" href="/favicon.ico">
<style>
@font-face{font-family:"Manrope";src:url("/assets/fonts/manrope-latin.woff2") format("woff2");font-weight:200 800;font-display:swap}
:root{--navy:#0e194c;--navy-deep:#080e2e;--electric:#0000f5;--sky:#54aee8;--violet:#8e61f2;--text:#25304F;--muted:#56607F;--rule:#d4d5d8;--error:#b00030}
*,*::before,*::after{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:1.5rem 1rem;font-family:"Manrope","Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:var(--text);background:radial-gradient(circle at 20% 10%,#1b2a73 0,var(--navy) 45%,var(--navy-deep) 100%)}
main{width:100%;max-width:26rem;background:#fff;border-radius:16px;padding:2.25rem 2rem;box-shadow:0 20px 60px rgba(0,0,0,.35)}
.brand{display:flex;align-items:center;gap:.6rem;font-weight:800;color:var(--navy);margin-bottom:1.5rem;font-size:.95rem}
.brand img{width:36px;height:36px}
h1{color:var(--navy);font-size:1.6rem;line-height:1.2;margin:0 0 .4rem;letter-spacing:-.015em}
p{margin:0 0 1.5rem;color:var(--muted);line-height:1.5}
label{display:block;font-weight:700;color:var(--navy);font-size:.95rem;margin-bottom:.35rem}
input{width:100%;font:inherit;font-size:1rem;padding:.75rem .9rem;border:1.5px solid var(--rule);border-radius:10px;margin-bottom:1.1rem;color:var(--text)}
input:focus{outline:3px solid var(--violet);outline-offset:1px;border-color:var(--navy)}
button{width:100%;font:inherit;font-weight:700;font-size:1rem;padding:.85rem 1.4rem;border-radius:999px;background:var(--navy);color:#fff;border:2px solid var(--navy);cursor:pointer;margin-top:.25rem}
button:hover{background:var(--electric);border-color:var(--electric)}
button:focus-visible{outline:3px solid var(--violet);outline-offset:3px}
.error{background:#fdecef;color:var(--error);border-radius:10px;padding:.7rem .9rem;margin:0 0 1.25rem;font-weight:600;font-size:.95rem}
.foot{margin:1.5rem 0 0;font-size:.85rem}
.foot a{color:var(--electric)}
</style>
</head>
<body>
<main>
  <div class="brand"><img src="/assets/img/feather-mark.svg" alt="">Bluebird Advisory</div>
  <h1>AI Adoption Insights</h1>
  <p>This dashboard is private. Please sign in to continue.</p>
  ${error ? `<div class="error" role="alert">${error}</div>` : ""}
  <form method="post" action="${BASE}/login">
    <label for="username">Username</label>
    <input id="username" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus>
    <label for="password">Password</label>
    <input id="password" name="password" type="password" autocomplete="current-password" required>
    <button type="submit">Sign in</button>
  </form>
  <p class="foot">Need access? Contact your Bluebird Advisory representative. <a href="/">Go to bluebirdadvisory.com.au</a></p>
</main>
</body>
</html>`;
  return new Response(html, { status, headers: { "Content-Type": "text/html; charset=utf-8", ...NO_STORE } });
}
