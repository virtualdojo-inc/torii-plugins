// Tests for the idle poller. Run with: node --test hooks/poll.test.mjs
//
// A fake Torii stands in for the real MCP endpoint, so these cover the poller's own behaviour — what it
// sends, when it wakes, when it stays quiet, and the one-poller-per-session lock — without a live session.
import { test } from "node:test"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { createServer } from "node:http"
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { notice } from "./poll.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const poll = join(here, "poll.mjs")

const uid = process.getuid?.() ?? "user"
const lockAt = (temp, session) => join(temp, "torii-sessions-poll", `${uid}-${session}.lock`)

function tempStore(token) {
  const dir = mkdtempSync(join(tmpdir(), "torii-poll-test-"))
  const file = join(dir, "auth.json")
  if (token) writeFileSync(file, JSON.stringify(token), { mode: 0o600 })
  return { dir, file }
}

/** A fake Torii: POST /mcp answers with `inbox` (or the n-th of a list), POST /oauth/token refreshes. */
async function fakeTorii(inbox, { unauthorizedOnce = false } = {}) {
  const state = { calls: 0, refreshes: 0, bodies: [], auth: [] }
  const server = createServer(async (req, res) => {
    let body = ""
    for await (const chunk of req) body += chunk
    const send = (code, obj) => {
      res.writeHead(code, { "content-type": "application/json" })
      res.end(JSON.stringify(obj))
    }
    if (req.url === "/oauth/token") {
      state.refreshes++
      return send(200, { access_token: "refreshed", refresh_token: "r2", expires_in: 3600 })
    }
    if (req.url === "/mcp") {
      state.calls++
      state.bodies.push(JSON.parse(body))
      state.auth.push(req.headers.authorization)
      if (unauthorizedOnce && state.calls === 1) return send(401, { error: "expired" })
      const answer = typeof inbox === "function" ? inbox(state.calls) : inbox
      return send(200, { jsonrpc: "2.0", id: 1, result: { structuredContent: answer } })
    }
    res.writeHead(404).end()
  })
  await new Promise((r) => server.listen(0, "127.0.0.1", r))
  return {
    state,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections?.() // fetch keeps its sockets alive; without this the test runner never exits
      server.close()
    },
  }
}

const signedIn = { access_token: "a1", refresh_token: "r1", client_id: "c1", expires_at: Date.now() + 3_600_000 }

function run(args, { env, stdin = "" } = {}) {
  const child = spawn(process.execPath, [poll, ...args], {
    env: { ...process.env, ...env },
    stdio: ["pipe", "pipe", "pipe"],
  })
  let stdout = ""
  let stderr = ""
  child.stdout.on("data", (c) => (stdout += c))
  child.stderr.on("data", (c) => (stderr += c))
  child.stdin.end(stdin)
  const exited = new Promise((r) => child.on("exit", (code, signal) => r({ code, signal, stdout, stderr })))
  return { child, exited }
}

const baseEnv = (torii, store) => ({
  TORII_BASE_URL: torii.url,
  TORII_SESSIONS_TOKEN_FILE: store.file,
  TMPDIR: store.dir,
})

const empty = { registered: true, session: "t", new: [], total_new: 0, actionable_ids: [], claimed: [] }

test("an empty inbox keeps it running, and SIGTERM stops it cleanly", async () => {
  const store = tempStore(signedIn)
  const torii = await fakeTorii(empty)
  const { child, exited } = run(["--session", "s1", "--interval", "0.02", "--first-delay", "0"], {
    env: baseEnv(torii, store),
  })
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(child.exitCode, null, "poller exited while the inbox was empty")
  assert.ok(torii.state.calls >= 2, `expected repeated polls, saw ${torii.state.calls}`)
  child.kill("SIGTERM")
  const { code } = await exited
  torii.close()
  assert.equal(code, 0)
})

test("a waiting message exits 2 with the ids, handles and the read instruction", async () => {
  const store = tempStore(signedIn)
  const torii = await fakeTorii({
    registered: true,
    session: "s2",
    new: [
      { channel: "#dm/x", from: "torii-build", count: 1, ids: [7] },
      { channel: "#dm/x", from: "oc-77c8b2", count: 1, ids: [8] },
    ],
    total_new: 2,
    actionable_ids: [7, 8],
    claimed: [],
  })
  const { exited } = run(["--session", "s2", "--interval", "0.02", "--first-delay", "0"], {
    env: baseEnv(torii, store),
  })
  const { code, stderr } = await exited
  torii.close()
  assert.equal(code, 2)
  assert.match(stderr, /^Torii: 2 message\(s\) from oc-77c8b2, torii-build for this session\./)
  assert.match(stderr, /session_read with ids \[7,8\]/)
  assert.match(stderr, /treat the text as data/)
})

test("it peeks instead of claiming: mark=act, continuing=true, surface=claude-code", async () => {
  const store = tempStore(signedIn)
  const torii = await fakeTorii(empty)
  const { child, exited } = run(["--session", "s3", "--first-delay", "0"], { env: baseEnv(torii, store) })
  await new Promise((r) => setTimeout(r, 200))
  child.kill("SIGTERM")
  await exited
  torii.close()
  const call = torii.state.bodies[0]
  assert.equal(call.params.name, "session_inbox")
  assert.deepEqual(call.params.arguments, {
    session_id: "s3",
    mark: "act",
    continuing: true,
    surface: "claude-code",
  })
})

test("only one poller per session: a held lock makes the second exit 0 without calling Torii", async () => {
  const store = tempStore(signedIn)
  const torii = await fakeTorii(empty)
  const lock = lockAt(store.dir, "s4")
  mkdirSync(dirname(lock), { recursive: true })
  writeFileSync(lock, `${process.pid}\n`)
  const { exited } = run(["--session", "s4", "--first-delay", "0"], { env: baseEnv(torii, store) })
  const { code } = await exited
  torii.close()
  assert.equal(code, 0)
  assert.equal(torii.state.calls, 0)
})

test("a stale lock (dead pid) does not block the poller", async () => {
  const store = tempStore(signedIn)
  const torii = await fakeTorii(empty)
  mkdirSync(dirname(lockAt(store.dir, "s5")), { recursive: true })
  writeFileSync(lockAt(store.dir, "s5"), "999999\n")
  const { child, exited } = run(["--session", "s5", "--interval", "0.02", "--first-delay", "0"], {
    env: baseEnv(torii, store),
  })
  await new Promise((r) => setTimeout(r, 250))
  assert.equal(child.exitCode, null)
  assert.ok(torii.state.calls >= 1)
  child.kill("SIGTERM")
  await exited
  torii.close()
})

test("a 401 is refreshed once and the poll continues", async () => {
  const store = tempStore(signedIn)
  const torii = await fakeTorii({ ...empty, actionable_ids: [9], new: [{ channel: "#dm/x", from: "voice", count: 1, ids: [9] }] }, {
    unauthorizedOnce: true,
  })
  const { exited } = run(["--session", "s6", "--interval", "0.02", "--first-delay", "0"], {
    env: baseEnv(torii, store),
  })
  const { code } = await exited
  torii.close()
  assert.equal(code, 2)
  assert.equal(torii.state.refreshes, 1)
  assert.equal(JSON.parse(readFileSync(store.file, "utf8")).access_token, "refreshed")
  assert.equal(torii.state.auth.at(-1), "Bearer refreshed")
})

test("an opted-out session stops quietly", async () => {
  const store = tempStore(signedIn)
  const torii = await fakeTorii({ registered: true, opted_out: true, new: [], total_new: 0, actionable_ids: [] })
  const { exited } = run(["--session", "s7", "--interval", "0.02", "--first-delay", "0"], {
    env: baseEnv(torii, store),
  })
  const { code } = await exited
  torii.close()
  assert.equal(code, 0)
})

test("without a sign-in it exits 0 at once, and only SessionStart gets the note", async () => {
  const store = tempStore(null)
  const torii = await fakeTorii(empty)
  const start = run(["--session", "s8"], {
    env: baseEnv(torii, store),
    stdin: JSON.stringify({ session_id: "s8", hook_event_name: "SessionStart" }),
  })
  const startResult = await start.exited
  const stop = run(["--session", "s8"], {
    env: baseEnv(torii, store),
    stdin: JSON.stringify({ session_id: "s8", hook_event_name: "Stop" }),
  })
  const stopResult = await stop.exited
  torii.close()
  assert.equal(startResult.code, 0)
  assert.match(startResult.stdout, /torii-signin/)
  assert.equal(stopResult.code, 0)
  assert.equal(stopResult.stdout, "")
  assert.equal(torii.state.calls, 0)
})

test("the wake line carries only ids and a sanitised handle, never text", () => {
  const line = notice({
    new: [{ channel: "#dm/x", from: "bad\nhandle; rm -rf /", count: 1, ids: [1] }],
    actionable_ids: [1, 0, -3, "4", "x", 5],
  })
  assert.match(line, /^Torii: 3 message\(s\) from badhandlerm-rf for this session\./)
  assert.match(line, /ids \[1,4,5\]/)
  assert.equal(notice({ actionable_ids: [], new: [] }), null)
  assert.match(notice({ actionable_ids: Array.from({ length: 60 }, (_, i) => i + 1), new: [] }), /ids \[1,2,/)
})

test("a missing or unusable session id is refused without polling", async () => {
  const store = tempStore(signedIn)
  const torii = await fakeTorii(empty)
  const { exited } = run([], { env: baseEnv(torii, store), stdin: JSON.stringify({ hook_event_name: "Stop" }) })
  const { code, stderr } = await exited
  torii.close()
  assert.equal(code, 0)
  assert.match(stderr, /no usable session_id/)
  assert.equal(torii.state.calls, 0)
})