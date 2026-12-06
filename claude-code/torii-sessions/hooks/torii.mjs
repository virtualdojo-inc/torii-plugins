// Torii client for the Claude Code plugin's background poller.
//
// The poller is a command hook, so it cannot use Claude Code's MCP connection (a hook gets JSON on stdin,
// not a tool). It holds its own Torii credential instead, exactly as the opencode plugin does: the narrow
// `session.hook` scope, which Torii grants alone and which can only register a session and read counts of
// waiting messages. It never reads or sends message text. The token lives in a 0600 file the user creates
// once with `login.mjs`.
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"

export const DEFAULT_BASE = "https://torii.virtualdojo.com"

export const baseUrl = () => (process.env.TORII_BASE_URL || DEFAULT_BASE).replace(/\/+$/, "")

/** The tool's data directory, as the plan asks (mode 0600), or wherever TORII_SESSIONS_TOKEN_FILE points. */
export const tokenPath = () =>
  process.env.TORII_SESSIONS_TOKEN_FILE || join(homedir(), ".claude", "torii-sessions-auth.json")

export class ToriiError extends Error {}

export function loadToken() {
  try {
    const t = JSON.parse(readFileSync(tokenPath(), "utf8"))
    return t && typeof t.access_token === "string" ? t : null
  } catch {
    return null
  }
}

export function saveToken(t) {
  const file = tokenPath()
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(t), { mode: 0o600 })
  chmodSync(tmp, 0o600) // a pre-existing file keeps its old mode otherwise
  renameSync(tmp, file)
}

async function json(res) {
  const body = await res.json().catch(() => ({}))
  return body
}

export async function refresh(t) {
  if (!t.refresh_token) throw new ToriiError("Torii sign-in expired: run the sign-in again")
  const res = await fetch(`${baseUrl()}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: t.refresh_token,
      client_id: t.client_id,
    }).toString(),
  })
  const j = await json(res)
  if (!res.ok || !j.access_token) throw new ToriiError(`Torii refused the refresh (${res.status}): sign in again`)
  const next = {
    ...t,
    access_token: j.access_token,
    refresh_token: j.refresh_token ?? t.refresh_token,
    expires_at: j.expires_in ? Date.now() + j.expires_in * 1000 - 30_000 : undefined,
  }
  saveToken(next)
  return next
}

/**
 * Call one Torii MCP tool over plain JSON-RPC (Torii keeps no session), refreshing once on a 401.
 * Returns the tool's structured payload.
 */
export async function call(tool, args, store = { load: loadToken, save: saveToken }) {
  let t = store.load()
  if (!t) throw new ToriiError("not signed in")
  if (t.expires_at && t.expires_at < Date.now()) t = await refresh(t)
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${baseUrl()}/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        authorization: `Bearer ${t.access_token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
    })
    if (res.status === 401 && attempt === 0) {
      t = await refresh(t)
      continue
    }
    const j = await json(res)
    if (!res.ok || j.error) throw new ToriiError(`Torii ${tool}: ${j.error?.message ?? res.status}`)
    const result = j.result
    const payload = result?.structuredContent
      ?? (result?.content?.[0]?.text ? JSON.parse(result.content[0].text) : {})
    if (result?.isError) throw new ToriiError(`Torii ${tool}: ${payload.error ?? "refused"}`)
    return payload
  }
}

/** Peek at this session's inbox: ids and counts only, never text, and it claims nothing (`continuing: true`). */
export const peek = (sessionId, surface = "claude-code") =>
  call("session_inbox", { session_id: sessionId, mark: "act", continuing: true, surface })