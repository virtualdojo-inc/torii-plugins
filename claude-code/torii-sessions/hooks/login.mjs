#!/usr/bin/env node
// One-time sign-in for the Claude Code plugin's background poller.
//
// The poller cannot borrow Claude Code's MCP sign-in: a command hook is a separate process and Claude Code
// does not hand it its MCP credential. So the plugin holds its own, exactly as the opencode plugin does: an
// OAuth 2.1 authorization-code flow with PKCE over a loopback redirect (RFC 8252), asking for one scope,
// `session.hook`, which Torii grants alone. It can register this session and read counts of waiting
// messages. It cannot read message text, send a message, or see anything else.
//
// Run it by hand, once per machine:
//   node <plugin>/hooks/login.mjs
// The token is written 0600 to ~/.claude/torii-sessions-auth.json (or TORII_SESSIONS_TOKEN_FILE).
import { createHash, randomBytes } from "node:crypto"
import { createServer } from "node:http"
import { spawn } from "node:child_process"
import { baseUrl, loadToken, saveToken, tokenPath } from "./torii.mjs"

const SCOPE = "session.hook"

const b64url = (b) => b.toString("base64url")

function openBrowser(url) {
  const cmd =
    process.platform === "darwin"
      ? ["open", url]
      : process.platform === "win32"
        ? ["cmd", "/c", "start", "", url]
        : ["xdg-open", url]
  spawn(cmd[0], cmd.slice(1), { stdio: "ignore", detached: true }).on("error", () => {}).unref()
}

const canOpenBrowser = () =>
  process.platform === "darwin" || process.platform === "win32" || !!process.env.DISPLAY || !!process.env.WAYLAND_DISPLAY

async function login() {
  const base = baseUrl()
  const meta = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json()
  const verifier = b64url(randomBytes(48))
  const challenge = b64url(createHash("sha256").update(verifier).digest())
  const state = b64url(randomBytes(16))

  let settle
  const got = new Promise((resolve, reject) => (settle = { resolve, reject }))
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://127.0.0.1")
    if (u.pathname !== "/callback") return void res.writeHead(404).end()
    res.writeHead(200, { "content-type": "text/plain" }).end("Torii session Cross-Talk is signed in. You can close this tab.")
    if (u.searchParams.get("state") !== state) return settle.reject(new Error("sign-in state mismatch"))
    const code = u.searchParams.get("code")
    if (code) settle.resolve(code)
    else settle.reject(new Error(`sign-in refused: ${u.searchParams.get("error_description") ?? u.searchParams.get("error")}`))
  })
  await new Promise((r) => server.listen(0, "127.0.0.1", r))
  const timer = setTimeout(() => settle.reject(new Error("sign-in timed out")), 5 * 60_000)
  try {
    const redirect = `http://127.0.0.1:${server.address().port}/callback`
    const reg = await (
      await fetch(meta.registration_endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "Torii sessions (Claude Code)",
          redirect_uris: [redirect],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        }),
      })
    ).json()
    const url =
      `${meta.authorization_endpoint}?` +
      new URLSearchParams({
        client_id: reg.client_id,
        redirect_uri: redirect,
        response_type: "code",
        code_challenge: challenge,
        code_challenge_method: "S256",
        resource: `${base}/mcp`,
        scope: SCOPE,
        state,
      })
    console.log(`Torii session Cross-Talk: sign in at\n\n  ${url}\n`)
    if (canOpenBrowser()) openBrowser(url)
    else console.log("Open that URL in a browser on this machine; a machine without a browser is not supported yet.")
    const code = await got
    const token = await (
      await fetch(`${base}/oauth/token`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          code_verifier: verifier,
          redirect_uri: redirect,
          client_id: reg.client_id,
          resource: `${base}/mcp`,
        }).toString(),
      })
    ).json()
    if (!token.access_token) throw new Error("Torii refused the sign-in")
    if (token.scope !== SCOPE) throw new Error(`Torii granted "${token.scope}", expected only ${SCOPE}`)
    saveToken({
      access_token: token.access_token,
      refresh_token: token.refresh_token,
      client_id: reg.client_id,
      expires_at: token.expires_in ? Date.now() + token.expires_in * 1000 - 30_000 : undefined,
    })
    console.log(`Signed in. Token written to ${tokenPath()} (mode 0600).`)
    console.log("Idle sessions will now collect Torii messages. Start a new Claude Code session, or run /torii-session on.")
  } finally {
    clearTimeout(timer)
    server.close()
  }
}

if (process.argv.includes("--status")) {
  const t = loadToken()
  console.log(t ? `signed in (${tokenPath()})` : `not signed in (${tokenPath()} does not exist)`)
  process.exit(t ? 0 : 1)
}

login().catch((e) => {
  console.error(`Torii sign-in failed: ${e.message ?? e}`)
  process.exit(1)
})