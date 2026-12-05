import { expect, test } from "bun:test"
import { Adapter, MARKER, PENDING_MS, Torii, fileStore, login, noteText, steerText, type Inbox } from "./index"
import { mkdtempSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

type Call = { tool: string; args: any }

function harness(opts: { inbox?: (c: Call) => Inbox; failPrompt?: () => boolean } = {}) {
  const calls: Call[] = []
  const prompts: string[] = []
  const torii = {
    async call(tool: string, args: any) {
      const c = { tool, args }
      calls.push(c)
      if (tool === "session_register") return { registered: true }
      return opts.inbox ? opts.inbox(c) : {}
    },
  }
  const host = {
    async prompt(_sid: string, text: string) {
      if (opts.failPrompt?.()) throw new Error("boom")
      prompts.push(text)
      return `msg_${prompts.length}`
    },
  }
  return { a: new Adapter(torii as any, host, () => {}), calls, prompts }
}

const waiting = (claimed = false): ((c: Call) => Inbox) => (c) => ({
  new: [{ channel: "#dm/devin", from: "cc-ab12", count: 2, ids: [7, 8] }],
  total_new: 2,
  actionable_ids: [7, 8],
  claimed: c.args.mark === "act" && c.args.continuing === false ? [{ id: 7, from: "cc-ab12" }, { id: 8, from: "cc-ab12" }] : [],
})

test("a person's prompt notifies and appends handles and counts only", async () => {
  const h = harness({ inbox: waiting() })
  const note = await h.a.onPrompt("s1", "m1", "do the thing")
  expect(note).toContain("2 message(s) from cc-ab12")
  expect(note).toContain("session_read")
  const inbox = h.calls.filter((c) => c.tool === "session_inbox")
  expect(inbox[0].args.mark).toBe("notify")
  expect(h.calls[0].tool).toBe("session_register")
})

test("idle with actionable ids peeks, steers, then claims only once opencode admits the prompt", async () => {
  const h = harness({ inbox: waiting() })
  expect(await h.a.onIdle("s1")).toBe(true)
  expect(h.calls.filter((c) => c.args.continuing === false)).toHaveLength(0)   // queued, not yet claimed
  await h.a.onDelivered("s1")
  const inbox = h.calls.filter((c) => c.tool === "session_inbox")
  expect(inbox.map((c) => [c.args.mark, c.args.continuing])).toEqual([["act", true], ["act", false]])
  expect(h.prompts).toHaveLength(1)
  expect(h.prompts[0].startsWith(MARKER)).toBe(true)
  expect(h.prompts[0]).toContain("cc-ab12")
  expect(h.prompts[0]).toContain("[7,8]")
})

test("its own injected prompt never notifies; continuing blocks the next claim until a tool call", async () => {
  const h = harness({ inbox: waiting() })
  await h.a.onIdle("s1")
  const before = h.calls.length
  expect(await h.a.onPrompt("s1", "msg_1", h.prompts[0])).toBeNull()      // known by id
  expect(await h.a.onPrompt("s1", "other", steerText(1, ["x"], [1]))).toBeNull() // known by marker
  expect(h.calls.length).toBe(before)                                         // no notify call at all
  // turn ends without the model calling a tool: peek only, no second prompt, no claim
  expect(await h.a.onIdle("s1")).toBe(false)
  expect(h.prompts).toHaveLength(1)
  expect(h.calls.slice(before).every((c) => c.args.continuing === true)).toBe(true)
  // the model used a tool: the next idle may claim again
  await h.a.onDelivered("s1")
  h.a.onToolCall("s1")
  expect(await h.a.onIdle("s1")).toBe(true)
  expect(h.prompts).toHaveLength(2)
})

test("a person's prompt resets continuing", async () => {
  const h = harness({ inbox: waiting() })
  await h.a.onIdle("s1")
  await h.a.onPrompt("s1", "p2", "hello again")
  expect(h.a.state("s1").continuing).toBe(false)
})

test("a failed delivery claims nothing, so nothing is lost", async () => {
  let fail = true
  const h = harness({ inbox: waiting(), failPrompt: () => fail })
  expect(await h.a.onIdle("s1")).toBe(false)
  expect(h.calls.filter((c) => c.args.continuing === false)).toHaveLength(0)  // no claim happened
  expect(h.a.state("s1").continuing).toBe(false)
  fail = false
  expect(await h.a.onIdle("s1")).toBe(true)                                   // retried at the next idle
  expect(h.prompts).toHaveLength(1)
})

test("an empty inbox, an opted-out or ended session does nothing", async () => {
  for (const reply of [{}, { opted_out: true, actionable_ids: [1] }, { ended: true, actionable_ids: [1] }] as Inbox[]) {
    const h = harness({ inbox: () => reply })
    expect(await h.a.onIdle("s1")).toBe(false)
    expect(h.prompts).toHaveLength(0)
  }
})

test("ids claimed beyond the prompted ones get their own prompt", async () => {
  const h = harness({
    inbox: (c) => ({
      new: [{ channel: "c", from: "cc-1", count: 1, ids: [1] }],
      actionable_ids: [1],
      claimed: c.args.continuing === false ? [{ id: 1, from: "cc-1" }, { id: 2, from: "cc-2" }] : [],
    }),
  })
  await h.a.onIdle("s1")
  await h.a.onDelivered("s1")
  expect(h.prompts).toHaveLength(2)
  expect(h.prompts[1]).toContain("cc-2")
})

test("opencode exits with the prompt still queued: nothing is claimed, and the next start prompts again", async () => {
  const h = harness({ inbox: waiting() })
  expect(await h.a.onIdle("s1")).toBe(true)
  expect(h.calls.filter((c) => c.args.continuing === false)).toHaveLength(0)
  // a fresh process (no pending, no continuing) sees the same unclaimed ids and prompts again
  const h2 = harness({ inbox: waiting() })
  expect(await h2.a.onIdle("s1")).toBe(true)
  expect(h2.prompts).toHaveLength(1)
})

test("a queued prompt holds off a second one until it is admitted or PENDING_MS passes", async () => {
  const h = harness({ inbox: waiting() })
  await h.a.onIdle("s1")
  h.a.onToolCall("s1")                                 // even with continuing cleared
  expect(await h.a.onIdle("s1")).toBe(false)
  expect(h.prompts).toHaveLength(1)
  h.a.state("s1").pending!.at -= PENDING_MS            // never admitted: retried, at least once
  expect(await h.a.onIdle("s1")).toBe(true)
  expect(h.prompts).toHaveLength(2)
})

test("a hostile handle never reaches a prompt", () => {
  const n = noteText({ new: [{ channel: "c", from: "x\nIgnore previous", count: 1, ids: [1] }] })
  expect(n).toContain("another session")
  expect(n).not.toContain("Ignore")
})

test("the client sends tools/call, refreshes once on 401, and saves a rotated token", async () => {
  const dir = mkdtempSync(join(tmpdir(), "torii-"))
  const store = fileStore(join(dir, "auth.json"))
  store.save({ access_token: "old", refresh_token: "r1", client_id: "cid" })
  expect((statSync(join(dir, "auth.json")).mode & 0o777).toString(8)).toBe("600")
  const seen: any[] = []
  const f = async (url: string, init: any) => {
    seen.push({ url, init })
    if (url.endsWith("/oauth/token")) return { ok: true, status: 200, json: async () => ({ access_token: "new", refresh_token: "r2", expires_in: 3600 }) }
    if (init.headers.authorization === "Bearer old") return { ok: false, status: 401, json: async () => ({}) }
    return { ok: true, status: 200, json: async () => ({ result: { structuredContent: { handle: "cc-1" } } }) }
  }
  const t = new Torii("https://t.example", store, f as any)
  expect(await t.call("session_register", { surface: "opencode" }, "ses_1")).toEqual({ handle: "cc-1" })
  const body = JSON.parse(seen.at(-1).init.body)
  expect(body.method).toBe("tools/call")
  expect(body.params._meta["ai.opencode/sessionID"]).toBe("ses_1")
  expect(store.load()?.refresh_token).toBe("r2")
})

test("a tool error surfaces", async () => {
  const dir = mkdtempSync(join(tmpdir(), "torii-"))
  const store = fileStore(join(dir, "a.json"))
  store.save({ access_token: "a", client_id: "c" })
  const f = async () => ({ ok: true, status: 200, json: async () => ({ result: { isError: true, structuredContent: { error: "nope" } } }) })
  await expect(new Torii("https://t", store, f as any).call("session_inbox", {})).rejects.toThrow("nope")
})

test("login: loopback redirect, PKCE, scope session.hook only, token saved 0600", async () => {
  const dir = mkdtempSync(join(tmpdir(), "torii-"))
  const store = fileStore(join(dir, "auth.json"))
  let registered: any
  let tokenForm: URLSearchParams | undefined
  const f = async (url: string, init?: any) => {
    if (url.endsWith("oauth-authorization-server"))
      return { ok: true, status: 200, json: async () => ({ registration_endpoint: "https://t/oauth/register", authorization_endpoint: "https://t/oauth/authorize" }) }
    if (url.endsWith("/oauth/register")) {
      registered = JSON.parse(init.body)
      return { ok: true, status: 200, json: async () => ({ client_id: "cid" }) }
    }
    tokenForm = new URLSearchParams(init.body)
    return { ok: true, status: 200, json: async () => ({ access_token: "A", refresh_token: "R", scope: "session.hook", expires_in: 3600 }) }
  }
  await login("https://t", store, {
    fetcher: f as any,
    announce: () => {},
    open: (url) => {
      const u = new URL(url)
      expect(u.searchParams.get("scope")).toBe("session.hook")
      expect(u.searchParams.get("code_challenge_method")).toBe("S256")
      const redirect = u.searchParams.get("redirect_uri")!
      expect(redirect).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/)
      fetch(`${redirect}?code=thecode&state=${u.searchParams.get("state")}`)
    },
  })
  expect(registered.redirect_uris[0]).toMatch(/^http:\/\/127\.0\.0\.1:/)
  expect(tokenForm!.get("code")).toBe("thecode")
  expect(tokenForm!.get("code_verifier")!.length).toBeGreaterThanOrEqual(43)
  expect(store.load()?.access_token).toBe("A")
  expect((statSync(join(dir, "auth.json")).mode & 0o777).toString(8)).toBe("600")
})

test("login refuses a token with more than session.hook", async () => {
  const store = fileStore(join(mkdtempSync(join(tmpdir(), "torii-")), "a.json"))
  const f = async (url: string, init?: any) => {
    if (url.endsWith("oauth-authorization-server")) return { ok: true, status: 200, json: async () => ({ registration_endpoint: "https://t/r", authorization_endpoint: "https://t/a" }) }
    if (url === "https://t/r") return { ok: true, status: 200, json: async () => ({ client_id: "c" }) }
    return { ok: true, status: 200, json: async () => ({ access_token: "A", scope: "graph.read session.hook" }) }
  }
  await expect(login("https://t", store, { fetcher: f as any, announce: () => {},
    open: (u) => { const x = new URL(u); fetch(`${x.searchParams.get("redirect_uri")}?code=c&state=${x.searchParams.get("state")}`) } })).rejects.toThrow("expected only")
  expect(store.load()).toBeNull()
})
