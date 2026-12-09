import test from "node:test";
import assert from "node:assert/strict";
import {
  syncContactToMyEmails,
  resetSendPulseListSyncTokenCache,
  cleanSourceTag,
  normalizeListEmail,
} from "./sendpulseListSync";

type Call = { url: string; init: any };

function fakeFetch(handler: (url: string, init: any) => { status: number; body: any }) {
  const calls: Call[] = [];
  const impl = (async (url: any, init: any) => {
    calls.push({ url: String(url), init });
    const { status, body } = handler(String(url), init);
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

test("ajoute avec la clé API, Name et source au carnet 128647", async () => {
  resetSendPulseListSyncTokenCache();
  const f = fakeFetch((url) => (url.includes("/emails/") ? { status: 404, body: {} } : { status: 200, body: { result: true } }));
  const r = await syncContactToMyEmails(
    { email: " Jean.Dupont@Gmail.com ", firstName: "Jean", source: "apex_discovery" },
    { fetchImpl: f.impl, env: { SENDPULSE_API_KEY: "k" }, isSuppressed: async () => false },
  );
  assert.deepEqual(r, { status: "added" });
  assert.equal(f.calls.length, 2);
  assert.equal(f.calls[0].url, "https://api.sendpulse.com/addressbooks/128647/emails/jean.dupont%40gmail.com");
  assert.equal(f.calls[1].url, "https://api.sendpulse.com/addressbooks/128647/emails");
  assert.equal(f.calls[1].init.headers.Authorization, "Bearer k");
  assert.deepEqual(JSON.parse(f.calls[1].init.body), {
    emails: [{ email: "jean.dupont@gmail.com", variables: { source: "apex_discovery", Name: "Jean" } }],
  });
});

test("OAuth client_credentials avec token mis en cache", async () => {
  resetSendPulseListSyncTokenCache();
  const f = fakeFetch((url) =>
    url.endsWith("/oauth/access_token")
      ? { status: 200, body: { access_token: "tok", expires_in: 3600 } }
      : url.includes("/emails/")
        ? { status: 404, body: {} }
        : { status: 200, body: { result: true } },
  );
  const deps = { fetchImpl: f.impl, env: { SENDPULSE_USER_ID: "id", SENDPULSE_SECRET: "s" }, isSuppressed: async () => false };
  await syncContactToMyEmails({ email: "a@b.fr", source: "x" }, deps);
  await syncContactToMyEmails({ email: "c@d.fr", source: "x" }, deps);
  assert.equal(f.calls.filter((c) => c.url.endsWith("/oauth/access_token")).length, 1);
  assert.equal(f.calls[1].init.headers.Authorization, "Bearer tok");
});

test("n'ajoute jamais une adresse désinscrite", async () => {
  resetSendPulseListSyncTokenCache();
  const f = fakeFetch(() => ({ status: 200, body: { result: true } }));
  const r = await syncContactToMyEmails(
    { email: "stop@b.fr", source: "x" },
    { fetchImpl: f.impl, env: { SENDPULSE_API_KEY: "k" }, isSuppressed: async () => true },
  );
  assert.deepEqual(r, { status: "skipped", reason: "suppressed" });
  assert.equal(f.calls.length, 0);
});

test("ne fait rien sans identifiants ou si désactivé", async () => {
  resetSendPulseListSyncTokenCache();
  const f = fakeFetch(() => ({ status: 200, body: { result: true } }));
  const deps = { fetchImpl: f.impl, isSuppressed: async () => false };
  assert.deepEqual(await syncContactToMyEmails({ email: "a@b.fr", source: "x" }, { ...deps, env: {} }), {
    status: "skipped",
    reason: "no_credentials",
  });
  assert.deepEqual(
    await syncContactToMyEmails({ email: "a@b.fr", source: "x" }, { ...deps, env: { SENDPULSE_API_KEY: "k", SENDPULSE_LIST_SYNC_ENABLED: "0" } }),
    { status: "skipped", reason: "disabled" },
  );
  assert.equal(f.calls.length, 0);
});

test("une panne SendPulse renvoie une erreur sans lever", async () => {
  resetSendPulseListSyncTokenCache();
  const impl = (async () => {
    throw new Error("network down");
  }) as unknown as typeof fetch;
  const r = await syncContactToMyEmails(
    { email: "a@b.fr", source: "x" },
    { fetchImpl: impl, env: { SENDPULSE_API_KEY: "k" }, isSuppressed: async () => false },
  );
  assert.equal(r.status, "error");
  const r500 = await syncContactToMyEmails(
    { email: "a@b.fr", source: "x" },
    { fetchImpl: fakeFetch(() => ({ status: 500, body: {} })).impl, env: { SENDPULSE_API_KEY: "k" }, isSuppressed: async () => false },
  );
  assert.deepEqual(r500, { status: "error", reason: "lookup_http_500" });
});

test("helpers", () => {
  assert.equal(cleanSourceTag("apex_achat_PEPTIDES_ENGINE"), "apex_achat_peptides_engine");
  assert.equal(normalizeListEmail("peptides-preview::a@b.fr"), null);
  assert.equal(normalizeListEmail("pas un mail"), null);
});

test("contact déjà présent → jamais ré-ajouté, seulement variables mises à jour ; absent → ajout ; erreur de lecture → aucun ajout", async () => {
  const env = { SENDPULSE_API_KEY: "k" };
  const isSuppressed = async () => false;
  const run = async (lookupStatus: number, existingVars: any[] = [], onlyIfNew?: boolean) => {
    resetSendPulseListSyncTokenCache();
    const { impl, calls } = fakeFetch((url, init) =>
      url.includes("/emails/") && !url.endsWith("/emails/variable") && !init?.method
        ? { status: lookupStatus, body: lookupStatus === 200 ? { email: "a@b.fr", status: 1, variables: existingVars } : {} }
        : { status: 200, body: { result: true } },
    );
    const result = await syncContactToMyEmails({ email: "a@b.fr", firstName: "Léa", source: "apex_prepeptides", onlyIfNew }, { fetchImpl: impl, env, isSuppressed });
    const adds = calls.filter((c) => c.init?.method === "POST" && c.url.endsWith("/addressbooks/128647/emails"));
    const updates = calls.filter((c) => c.init?.method === "POST" && c.url.endsWith("/emails/variable"));
    return { result, adds: adds.length, updates: updates.map((c) => JSON.parse(c.init.body)) };
  };
  for (const flag of [undefined, true, false]) {
    assert.deepEqual(await run(200, [{ name: "Name", value: "Marie" }], flag), {
      result: { status: "updated" },
      adds: 0,
      updates: [{ email: "a@b.fr", variables: [{ name: "source", value: "apex_prepeptides" }] }],
    });
  }
  assert.deepEqual(await run(200, []), {
    result: { status: "updated" },
    adds: 0,
    updates: [{ email: "a@b.fr", variables: [{ name: "source", value: "apex_prepeptides" }, { name: "Name", value: "Léa" }] }],
  });
  assert.deepEqual(await run(404), { result: { status: "added" }, adds: 1, updates: [] });
  assert.deepEqual(await run(500), { result: { status: "error", reason: "lookup_http_500" }, adds: 0, updates: [] });
  assert.deepEqual(await run(429), { result: { status: "error", reason: "lookup_http_429" }, adds: 0, updates: [] });
});
