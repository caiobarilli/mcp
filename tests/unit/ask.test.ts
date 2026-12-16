import { exports } from "cloudflare:workers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { handleAsk, type AskEnv } from "../../src/http/ask.js";

const ORIGIN = "https://caiobarilli.github.io";

function askRequest(body: unknown, ip = "203.0.113.10"): Request {
  return new Request("https://mcp.caiobarilli.workers.dev/ask", {
    method: "POST",
    headers: { Origin: ORIGIN, "CF-Connecting-IP": ip, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const staticEnv: AskEnv = { ASK_LLM_ENABLED: "false" };

describe("POST /ask — CORS", () => {
  it("answers OPTIONS from the portfolio origin with 204 and CORS headers", async () => {
    const response = await handleAsk(
      new Request("https://mcp.caiobarilli.workers.dev/ask", {
        method: "OPTIONS",
        headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST" },
      }),
      staticEnv,
    );
    expect(response.status).toBe(204);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
  });

  it("rejects OPTIONS from other origins with 403 and no CORS grant", async () => {
    const response = await handleAsk(
      new Request("https://mcp.caiobarilli.workers.dev/ask", {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example" },
      }),
      staticEnv,
    );
    expect(response.status).toBe(403);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("omits CORS headers on responses without an allowed Origin", async () => {
    const request = new Request("https://mcp.caiobarilli.workers.dev/ask", {
      method: "POST",
      headers: { "CF-Connecting-IP": "198.51.100.1", "Content-Type": "application/json" },
      body: JSON.stringify({ question: "quem é o Caio?" }),
    });
    const response = await handleAsk(request, staticEnv);
    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("blocks local dev origins on OPTIONS and POST when ASK_DEV_ALLOW_LOCALHOST is unset", async () => {
    for (const localOrigin of ["http://127.0.0.1:3000", "http://localhost:3000"]) {
      const preflight = await handleAsk(
        new Request("https://mcp.caiobarilli.workers.dev/ask", {
          method: "OPTIONS",
          headers: { Origin: localOrigin, "Access-Control-Request-Method": "POST" },
        }),
        staticEnv,
      );
      expect(preflight.status).toBe(403);
      expect(preflight.headers.get("Access-Control-Allow-Origin")).toBeNull();

      const post = await handleAsk(
        new Request("https://mcp.caiobarilli.workers.dev/ask", {
          method: "POST",
          headers: {
            Origin: localOrigin,
            "CF-Connecting-IP": "198.51.100.2",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ question: "quem é o Caio?", provider: "static" }),
        }),
        staticEnv,
      );
      expect(post.status).toBe(200);
      expect(post.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
  });

  it("allows local dev origins on OPTIONS and POST when ASK_DEV_ALLOW_LOCALHOST=true and reflects only the authorized origin", async () => {
    const devCorsEnv: AskEnv = { ASK_LLM_ENABLED: "false", ASK_DEV_ALLOW_LOCALHOST: "true" };

    for (const localOrigin of ["http://127.0.0.1:3000", "http://localhost:3000"]) {
      const preflight = await handleAsk(
        new Request("https://mcp.caiobarilli.workers.dev/ask", {
          method: "OPTIONS",
          headers: { Origin: localOrigin, "Access-Control-Request-Method": "POST" },
        }),
        devCorsEnv,
      );
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(localOrigin);
      expect(preflight.headers.get("Vary")).toBe("Origin");

      const post = await handleAsk(
        new Request("https://mcp.caiobarilli.workers.dev/ask", {
          method: "POST",
          headers: {
            Origin: localOrigin,
            "CF-Connecting-IP": "198.51.100.3",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ question: "quem é o Caio?", provider: "static" }),
        }),
        devCorsEnv,
      );
      expect(post.status).toBe(200);
      expect(post.headers.get("Access-Control-Allow-Origin")).toBe(localOrigin);
      expect(post.headers.get("Vary")).toBe("Origin");
    }

    // Production origin stays authorized with dev flag on
    const prodPreflight = await handleAsk(
      new Request("https://mcp.caiobarilli.workers.dev/ask", {
        method: "OPTIONS",
        headers: { Origin: ORIGIN, "Access-Control-Request-Method": "POST" },
      }),
      devCorsEnv,
    );
    expect(prodPreflight.status).toBe(204);
    expect(prodPreflight.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);

    // Unknown origins stay blocked even with dev flag on
    for (const blockedOrigin of ["https://evil.example", "http://127.0.0.1:4000"]) {
      const blocked = await handleAsk(
        new Request("https://mcp.caiobarilli.workers.dev/ask", {
          method: "OPTIONS",
          headers: { Origin: blockedOrigin, "Access-Control-Request-Method": "POST" },
        }),
        devCorsEnv,
      );
      expect(blocked.status).toBe(403);
      expect(blocked.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
  });
});

describe("POST /ask — contract", () => {
  it("answers via=static with provider static and sources (LLM flag off)", async () => {
    const response = await handleAsk(askRequest({ question: "quem é o Caio?" }), staticEnv);
    expect(response.status).toBe(200);
    const body = await response.json<{
      answer: string;
      provider: string;
      sources: { tool: string; ref: string }[];
    }>();
    expect(body.provider).toBe("static");
    expect(body.answer.length).toBeGreaterThan(0);
    expect(body.sources[0]?.tool).toBe("get_profile");
    expect(body.sources[0]?.ref).toMatch(/^https?:\/\//);
  });

  it("rejects an unknown provider with 400", async () => {
    const response = await handleAsk(
      askRequest({ question: "oi", via: "gemini" }, "203.0.113.11"),
      staticEnv,
    );
    expect(response.status).toBe(400);
    const body = await response.json<{ error: string }>();
    expect(body.error).toBe("invalid_request");
  });

  it("rejects oversized bodies with 413", async () => {
    const response = await handleAsk(
      askRequest({ question: "x".repeat(3_000) }, "203.0.113.12"),
      staticEnv,
    );
    expect(response.status).toBe(413);
    expect((await response.json<{ error: string }>()).error).toBe("payload_too_large");
  });

  it("rejects invalid JSON with 400", async () => {
    const request = new Request("https://mcp.caiobarilli.workers.dev/ask", {
      method: "POST",
      headers: { Origin: ORIGIN, "CF-Connecting-IP": "203.0.113.13" },
      body: "not-json",
    });
    const response = await handleAsk(request, staticEnv);
    expect(response.status).toBe(400);
  });

  it("rejects non-POST with 405", async () => {
    const response = await handleAsk(
      new Request("https://mcp.caiobarilli.workers.dev/ask", { method: "GET" }),
      staticEnv,
    );
    expect(response.status).toBe(405);
  });
});

describe("POST /ask — LLM providers and fallback", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns 503 provider_unavailable when the flag is off", async () => {
    const response = await handleAsk(
      askRequest({ question: "quem é o Caio?", via: "workers-ai" }, "203.0.113.20"),
      staticEnv,
    );
    expect(response.status).toBe(503);
    expect((await response.json<{ error: string }>()).error).toBe("provider_unavailable");
  });

  it("uses the Workers AI binding when the flag is on", async () => {
    const env = {
      ASK_LLM_ENABLED: "true",
      AI: { run: vi.fn().mockResolvedValue({ response: "Resposta via Workers AI." }) },
    };
    const response = await handleAsk(
      askRequest({ question: "quem é o Caio?", via: "workers-ai" }, "203.0.113.21"),
      env,
    );
    expect(response.status).toBe(200);
    const body = await response.json<{ provider: string; meta: { model: string } }>();
    expect(body.provider).toBe("cloudflare");
    expect(body.meta.model).toContain("@cf/");
  });

  it("falls back to Groq when Workers AI fails", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ choices: [{ message: { content: "Resposta via Groq." } }] }), {
        status: 200,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const env = {
      ASK_LLM_ENABLED: "true",
      GROQ_API_KEY: "test-key",
      AI: { run: vi.fn().mockRejectedValue(new Error("workers ai down")) },
    };
    const response = await handleAsk(
      askRequest({ question: "quem é o Caio?", via: "workers-ai" }, "203.0.113.22"),
      env,
    );
    expect(response.status).toBe(200);
    const body = await response.json<{ provider: string }>();
    expect(body.provider).toBe("groq");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.groq.com/openai/v1/chat/completions",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("falls back to the communicated static answer when every LLM fails", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("groq down"));
    vi.stubGlobal("fetch", fetchMock);
    const env = {
      ASK_LLM_ENABLED: "true",
      AI: { run: vi.fn().mockRejectedValue(new Error("down")) },
    };
    const response = await handleAsk(
      askRequest({ question: "quem é o Caio?", via: "groq" }, "203.0.113.23"),
      env,
    );
    expect(response.status).toBe(200);
    const body = await response.json<{
      provider: string;
      fallback: { from: string; reason: string };
    }>();
    expect(body.provider).toBe("static");
    expect(body.fallback.from).toBe("groq");
    expect(body.fallback.reason).toBe("unavailable");
  });

  it("never reaches the LLM without an API key", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const env = { ASK_LLM_ENABLED: "true" };
    const response = await handleAsk(
      askRequest({ question: "quem é o Caio?", via: "groq" }, "203.0.113.24"),
      env,
    );
    expect(response.status).toBe(200);
    expect((await response.json<{ provider: string }>()).provider).toBe("static");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("POST /ask — rate limiting", () => {
  it("applies the 10/minute cap via the in-isolate limiter when no binding exists", async () => {
    const ip = "203.0.113.30";
    for (let i = 0; i < 10; i += 1) {
      const response = await handleAsk(
        askRequest({ question: `pergunta ${String(i)}` }, ip),
        staticEnv,
      );
      expect(response.status).toBe(200);
    }
    const blocked = await handleAsk(askRequest({ question: "11ª" }, ip), staticEnv);
    expect(blocked.status).toBe(429);
    expect((await blocked.json<{ error: string }>()).error).toBe("quota_exceeded");
  });

  it("enforces the daily cap through the KV binding when present", async () => {
    const store = new Map<string, string>();
    const env = {
      ...staticEnv,
      ASK_RATE_LIMIT_DAY: {
        get: (key: string) => Promise.resolve(store.get(key) ?? null),
        put: (key: string, value: string) => {
          store.set(key, value);
          return Promise.resolve();
        },
      },
    };
    const ip = "203.0.113.31";
    for (let i = 0; i < 100; i += 1) {
      await handleAsk(askRequest({ question: `pergunta ${String(i)}` }, ip), env);
    }
    const blocked = await handleAsk(askRequest({ question: "101ª" }, ip), env);
    expect(blocked.status).toBe(429);
  });

  it("uses the native minute rate-limit binding when present", async () => {
    let calls = 0;
    const env = {
      ...staticEnv,
      ASK_RATE_LIMIT_MINUTE: {
        limit: () => {
          calls += 1;
          return Promise.resolve({ success: calls <= 1 });
        },
      },
    };
    const ok = await handleAsk(askRequest({ question: "primeira" }, "203.0.113.32"), env);
    expect(ok.status).toBe(200);
    const blocked = await handleAsk(askRequest({ question: "segunda" }, "203.0.113.32"), env);
    expect(blocked.status).toBe(429);
  });
});

describe("POST /ask — frontend V2 contract", () => {
  it("accepts provider and tool/args fields from the frontend", async () => {
    const response = await handleAsk(
      askRequest(
        { question: "fale dos projetos", provider: "static", tool: "list_projects", args: {} },
        "203.0.113.40",
      ),
      staticEnv,
    );
    expect(response.status).toBe(200);
    const body = await response.json<{
      provider: string;
      sources: { tool: string; ref: string }[];
    }>();
    expect(body.provider).toBe("static");
    expect(body.sources.some((s) => s.tool === "list_projects")).toBe(true);
    expect(body.sources[0]?.tool).toBe("list_projects");
    expect(body.sources.every((s) => /^https?:\/\//.test(s.ref))).toBe(true);
  });

  it("keeps back-compat with the via field", async () => {
    const response = await handleAsk(
      askRequest({ question: "quem é o Caio?", via: "static" }, "203.0.113.41"),
      staticEnv,
    );
    expect(response.status).toBe(200);
    expect((await response.json<{ provider: string }>()).provider).toBe("static");
  });

  it("rejects ambiguous provider + via with 400", async () => {
    const response = await handleAsk(
      askRequest({ question: "oi", provider: "static", via: "groq" }, "203.0.113.42"),
      staticEnv,
    );
    expect(response.status).toBe(400);
    expect((await response.json<{ error: string }>()).error).toBe("ambiguous_provider");
  });

  it("treats deepseek without key/model as unavailable and communicates the static fallback", async () => {
    const response = await handleAsk(
      askRequest({ question: "quem é o Caio?", provider: "deepseek" }, "203.0.113.43"),
      { ASK_LLM_ENABLED: "true" },
    );
    expect(response.status).toBe(200);
    const body = await response.json<{
      provider: string;
      fallback: { from: string; reason: string };
    }>();
    expect(body.provider).toBe("static");
    expect(body.fallback.from).toBe("deepseek");
    expect(body.fallback.reason).toBe("unavailable");
  });

  it("routes deepseek through OrcaRouter when key and allowlisted free model are set", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(
          JSON.stringify({ choices: [{ message: { content: "Resposta DeepSeek." } }] }),
          { status: 200 },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    const env = {
      ASK_LLM_ENABLED: "true",
      ORCAROUTER_API_KEY: "test-key",
      ORCAROUTER_MODEL: "deepseek/deepseek-v4.1-flash-1214-free",
    };
    const response = await handleAsk(
      askRequest({ question: "quem é o Caio?", provider: "deepseek" }, "203.0.113.44"),
      env,
    );
    expect(response.status).toBe(200);
    const body = await response.json<{ provider: string; meta: { model: string | null } }>();
    expect(body.provider).toBe("deepseek");
    expect(body.meta.model).toBe("deepseek/deepseek-v4.1-flash-1214-free");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://api.orcarouter.ai/v1/chat/completions",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("rejects non-free OrcaRouter model ids without calling fetch and falls back to static", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await handleAsk(
      askRequest({ question: "quem é o Caio?", provider: "deepseek" }, "203.0.113.45"),
      {
        ASK_LLM_ENABLED: "true",
        ORCAROUTER_API_KEY: "test-key",
        ORCAROUTER_MODEL: "deepseek/deepseek-chat",
      },
    );
    expect(response.status).toBe(200);
    const body = await response.json<{
      provider: string;
      fallback: { from: string; reason: string };
    }>();
    expect(body.provider).toBe("static");
    expect(body.fallback).toEqual({ from: "deepseek", reason: "unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("falls back to static when cloudflare AI binding or groq secret is missing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const missingAi = await handleAsk(
      askRequest({ question: "quem é o Caio?", provider: "cloudflare" }, "203.0.113.46"),
      { ASK_LLM_ENABLED: "true" },
    );
    expect(missingAi.status).toBe(200);
    expect(
      await missingAi.json<{ provider: string; fallback: { from: string; reason: string } }>(),
    ).toMatchObject({
      provider: "static",
      fallback: { from: "cloudflare", reason: "unavailable" },
    });

    const missingGroq = await handleAsk(
      askRequest({ question: "quem é o Caio?", provider: "groq" }, "203.0.113.47"),
      { ASK_LLM_ENABLED: "true" },
    );
    expect(missingGroq.status).toBe(200);
    expect(
      await missingGroq.json<{ provider: string; fallback: { from: string; reason: string } }>(),
    ).toMatchObject({
      provider: "static",
      fallback: { from: "groq", reason: "unavailable" },
    });

    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("POST /ask — Static MCP formatting and tool/args regression", () => {
  type AskResponseBody = {
    answer: string;
    provider: string;
    sources: { tool: string; ref: string }[];
    fallback?: { from: string; reason: string };
    meta: { locale: string; model: string | null };
  };

  function assertReadableAnswer(answer: string): void {
    expect(answer).not.toContain('{"meta"');
    expect(answer).not.toContain('"data":');
    expect(answer).not.toMatch(
      /^\[(get_stack|list_projects|get_experience|get_articles|get_project)\]/m,
    );
  }

  it("formats get_stack in pt-br without raw JSON or truncation", async () => {
    const response = await handleAsk(
      askRequest(
        { question: "Quais tecnologias você utiliza?", locale: "pt-br", provider: "static" },
        "203.0.113.50",
      ),
      staticEnv,
    );
    expect(response.status).toBe(200);
    const body = await response.json<AskResponseBody>();
    expect(body.provider).toBe("static");
    assertReadableAnswer(body.answer);
    expect(body.answer).toContain("Backend:");
    expect(body.answer).toContain("DevOps, Cloud & IaC:");
    expect(body.answer).toContain("PHP");
    expect(body.answer).toContain("Laravel");
    expect(body.answer).toContain("Angular");
    expect(body.sources).toHaveLength(1);
    expect(body.sources[0]?.tool).toBe("get_stack");
    expect(body.sources[0]?.ref).toMatch(/^https?:\/\//);
  });

  it("formats get_stack in en without raw JSON or truncation", async () => {
    const response = await handleAsk(
      askRequest(
        { question: "What tech stack do you use?", locale: "en", provider: "static" },
        "203.0.113.51",
      ),
      staticEnv,
    );
    expect(response.status).toBe(200);
    const body = await response.json<AskResponseBody>();
    assertReadableAnswer(body.answer);
    expect(body.answer).toContain("Backend:");
    expect(body.answer).toContain("DevOps, Cloud & IaC:");
    expect(body.answer).toContain("Terraform");
    expect(body.sources[0]?.tool).toBe("get_stack");
  });

  it("formats list_projects, get_experience and get_articles without raw JSON", async () => {
    const cases = [
      {
        question: "Quais são os projetos?",
        tool: "list_projects",
        expected: "Projetos:",
        ip: "203.0.113.52",
      },
      {
        question: "Qual sua experiência profissional?",
        tool: "get_experience",
        expected: "Experiência principal:",
        ip: "203.0.113.53",
      },
      {
        question: "Quais artigos você publicou?",
        tool: "get_articles",
        expected: "Artigos:",
        ip: "203.0.113.54",
      },
    ];

    for (const item of cases) {
      const response = await handleAsk(
        askRequest({ question: item.question, locale: "pt-br", provider: "static" }, item.ip),
        staticEnv,
      );
      expect(response.status).toBe(200);
      const body = await response.json<AskResponseBody>();
      assertReadableAnswer(body.answer);
      expect(body.answer).toContain(item.expected);
      expect(body.sources[0]?.tool).toBe(item.tool);
      expect(body.sources[0]?.ref).toMatch(/^https?:\/\//);
    }
  });

  it("respects explicit tool/args including get_project and filters", async () => {
    const projectRes = await handleAsk(
      askRequest(
        {
          question: "Detalhes do Keeptask",
          locale: "pt-br",
          provider: "static",
          tool: "get_project",
          args: { slug: "keeptask" },
        },
        "203.0.113.55",
      ),
      staticEnv,
    );
    expect(projectRes.status).toBe(200);
    const projectBody = await projectRes.json<AskResponseBody>();
    assertReadableAnswer(projectBody.answer);
    expect(projectBody.answer).toContain("Keeptask");
    expect(projectBody.answer).toContain("Estudo de caso:");
    expect(projectBody.sources[0]?.tool).toBe("get_project");
    expect(projectBody.sources[0]?.ref).toContain("/projects/keeptask/");

    const filteredStackRes = await handleAsk(
      askRequest(
        {
          question: "Infraestrutura",
          locale: "en",
          provider: "static",
          tool: "get_stack",
          args: { domain: "devops-iac" },
        },
        "203.0.113.56",
      ),
      staticEnv,
    );
    expect(filteredStackRes.status).toBe(200);
    const filteredStackBody = await filteredStackRes.json<AskResponseBody>();
    assertReadableAnswer(filteredStackBody.answer);
    expect(filteredStackBody.answer).toContain("Terraform");
    expect(filteredStackBody.answer).not.toContain("- PHP:");
    expect(filteredStackBody.sources[0]?.tool).toBe("get_stack");

    const invalidArgsRes = await handleAsk(
      askRequest(
        {
          question: "Detalhes",
          locale: "pt-br",
          provider: "static",
          tool: "get_project",
          args: { slug: "inexistente" },
        },
        "203.0.113.57",
      ),
      staticEnv,
    );
    expect(invalidArgsRes.status).toBe(200);
    const invalidArgsBody = await invalidArgsRes.json<AskResponseBody>();
    assertReadableAnswer(invalidArgsBody.answer);
    expect(invalidArgsBody.sources[0]?.tool).toBe("get_profile");
  });

  it("formats readable static fallback when LLM provider fails on stack question", async () => {
    const response = await handleAsk(
      askRequest(
        { question: "Quais tecnologias você utiliza?", locale: "pt-br", provider: "groq" },
        "203.0.113.58",
      ),
      { ASK_LLM_ENABLED: "true" },
    );
    expect(response.status).toBe(200);
    const body = await response.json<AskResponseBody>();
    expect(body.provider).toBe("static");
    expect(body.fallback).toEqual({ from: "groq", reason: "unavailable" });
    assertReadableAnswer(body.answer);
    expect(body.answer).toContain("Backend:");
    expect(body.sources[0]?.tool).toBe("get_stack");
  });
});

describe("POST /ask — AI providers contract, errors and timeouts (mocked)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns 503 provider_unavailable for cloudflare, groq and deepseek when flag is off", async () => {
    const providers = ["cloudflare", "groq", "deepseek"] as const;
    for (const [index, provider] of providers.entries()) {
      const response = await handleAsk(
        askRequest({ question: "Stack?", provider }, `203.0.113.${String(60 + index)}`),
        staticEnv,
      );
      expect(response.status).toBe(503);
      expect((await response.json<{ error: string }>()).error).toBe("provider_unavailable");
    }
  });

  it("falls back to static with communicated fallback on Groq timeout and HTTP 500", async () => {
    const abortError = new DOMException("Timed out", "TimeoutError");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(abortError));
    const timeoutRes = await handleAsk(
      askRequest({ question: "Stack?", provider: "groq" }, "203.0.113.65"),
      { ASK_LLM_ENABLED: "true", GROQ_API_KEY: "mock-key" },
    );
    expect(timeoutRes.status).toBe(200);
    const timeoutBody = await timeoutRes.json<{
      provider: string;
      answer: string;
      fallback: { from: string; reason: string };
    }>();
    expect(timeoutBody.provider).toBe("static");
    expect(timeoutBody.fallback).toEqual({ from: "groq", reason: "unavailable" });
    expect(timeoutBody.answer).not.toContain('{"meta"');

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("upstream error", { status: 500 })),
    );
    const errRes = await handleAsk(
      askRequest({ question: "Stack?", provider: "groq" }, "203.0.113.66"),
      { ASK_LLM_ENABLED: "true", GROQ_API_KEY: "mock-key" },
    );
    expect(errRes.status).toBe(200);
    const errBody = await errRes.json<{
      provider: string;
      fallback: { from: string; reason: string };
    }>();
    expect(errBody.provider).toBe("static");
    expect(errBody.fallback).toEqual({ from: "groq", reason: "unavailable" });
  });

  it("falls back to static on DeepSeek timeout, HTTP error, missing key and model mismatch with minimal diagnostic logs", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      const missingKeyRes = await handleAsk(
        askRequest({ question: "Stack?", provider: "deepseek" }, "203.0.113.67"),
        {
          ASK_LLM_ENABLED: "true",
          ORCAROUTER_MODEL: "deepseek/deepseek-v4.1-flash-1214-free",
        },
      );
      expect(missingKeyRes.status).toBe(200);
      expect(
        await missingKeyRes.json<{
          provider: string;
          fallback: { from: string; reason: string };
        }>(),
      ).toMatchObject({
        provider: "static",
        fallback: { from: "deepseek", reason: "unavailable" },
      });

      const mismatchRes = await handleAsk(
        askRequest({ question: "Stack?", provider: "deepseek" }, "203.0.113.67"),
        {
          ASK_LLM_ENABLED: "true",
          ORCAROUTER_API_KEY: "secret-should-not-log",
          ORCAROUTER_MODEL: "deepseek/deepseek-chat",
        },
      );
      expect(mismatchRes.status).toBe(200);
      expect(
        await mismatchRes.json<{ provider: string; fallback: { from: string; reason: string } }>(),
      ).toMatchObject({
        provider: "static",
        fallback: { from: "deepseek", reason: "unavailable" },
      });

      const abortError = new DOMException("Timed out", "TimeoutError");
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(abortError));
      const timeoutRes = await handleAsk(
        askRequest({ question: "Stack?", provider: "deepseek" }, "203.0.113.67"),
        {
          ASK_LLM_ENABLED: "true",
          ORCAROUTER_API_KEY: "secret-should-not-log",
          ORCAROUTER_MODEL: "deepseek/deepseek-v4.1-flash-1214-free",
        },
      );
      expect(timeoutRes.status).toBe(200);
      expect(
        await timeoutRes.json<{ provider: string; fallback: { from: string; reason: string } }>(),
      ).toMatchObject({
        provider: "static",
        fallback: { from: "deepseek", reason: "unavailable" },
      });

      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(new Response("model not found", { status: 404 })),
      );
      const httpRes = await handleAsk(
        askRequest({ question: "Stack?", provider: "deepseek" }, "203.0.113.67"),
        {
          ASK_LLM_ENABLED: "true",
          ORCAROUTER_API_KEY: "secret-should-not-log",
          ORCAROUTER_MODEL: "deepseek/deepseek-v4.1-flash-1214-free",
        },
      );
      expect(httpRes.status).toBe(200);
      expect(
        await httpRes.json<{ provider: string; fallback: { from: string; reason: string } }>(),
      ).toMatchObject({
        provider: "static",
        fallback: { from: "deepseek", reason: "unavailable" },
      });

      const logs = logSpy.mock.calls.map((call) => String(call[0]));
      expect(logs.some((line) => line.includes('"errorCode":"ORCAROUTER_MISSING_KEY"'))).toBe(true);
      expect(logs.some((line) => line.includes('"errorCode":"ORCAROUTER_MODEL_MISMATCH"'))).toBe(
        true,
      );
      expect(logs.some((line) => line.includes('"errorCode":"ORCAROUTER_TIMEOUT"'))).toBe(true);
      expect(logs.some((line) => line.includes('"errorCode":"ORCAROUTER_HTTP_404"'))).toBe(true);
      for (const line of logs) {
        expect(line).not.toContain("secret-should-not-log");
        expect(line).not.toContain("Stack?");
        expect(line).not.toContain("model not found");
      }
    } finally {
      logSpy.mockRestore();
    }
  });

  it("returns model metadata for cloudflare and groq when mocked providers succeed", async () => {
    const aiRun = vi.fn().mockResolvedValue({ response: "Resposta Workers AI." });
    const cfRes = await handleAsk(
      askRequest({ question: "Stack?", provider: "cloudflare" }, "203.0.113.68"),
      {
        ASK_LLM_ENABLED: "true",
        AI: { run: aiRun },
      },
    );
    expect(cfRes.status).toBe(200);
    const cfBody = await cfRes.json<{ provider: string; meta: { model: string | null } }>();
    expect(cfBody.provider).toBe("cloudflare");
    expect(cfBody.meta.model).toBe("@cf/meta/llama-3.3-70b-instruct-fp8-fast");
    expect(aiRun).toHaveBeenCalledWith(
      "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
      expect.any(Object),
    );

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ choices: [{ message: { content: "Resposta Groq." } }] }), {
          status: 200,
        }),
      ),
    );
    const groqRes = await handleAsk(
      askRequest({ question: "Stack?", provider: "groq" }, "203.0.113.69"),
      { ASK_LLM_ENABLED: "true", GROQ_API_KEY: "mock-key" },
    );
    expect(groqRes.status).toBe(200);
    const groqBody = await groqRes.json<{ provider: string; meta: { model: string | null } }>();
    expect(groqBody.provider).toBe("groq");
    expect(groqBody.meta.model).toBe("openai/gpt-oss-120b");
  });

  it("isolates cloudflare failure without calling groq when ASK_DISABLE_RESERVE is enabled", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const response = await handleAsk(
      askRequest({ question: "Stack?", provider: "cloudflare" }, "203.0.113.71"),
      {
        ASK_LLM_ENABLED: "true",
        ASK_DISABLE_RESERVE: "true",
        GROQ_API_KEY: "mock-key",
        AI: { run: vi.fn().mockRejectedValue(new Error("workers ai failed")) },
      },
    );
    expect(response.status).toBe(200);
    const body = await response.json<{
      provider: string;
      fallback: { from: string; reason: string };
    }>();
    expect(body.provider).toBe("static");
    expect(body.fallback).toEqual({ from: "cloudflare", reason: "unavailable" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("handles POST /ask with provider=static through the Worker fetch entrypoint", async () => {
    const response = await exports.default.fetch("https://mcp.caiobarilli.workers.dev/ask", {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "CF-Connecting-IP": "203.0.113.70",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        question: "Quais tecnologias você utiliza?",
        locale: "pt-br",
        provider: "static",
      }),
    });
    expect(response.status).toBe(200);
    const body = await response.json<{
      answer: string;
      provider: string;
      sources: { tool: string; ref: string }[];
      meta: { locale: string; model: string | null };
    }>();
    expect(body.provider).toBe("static");
    expect(body.meta).toEqual({ locale: "pt-br", model: null });
    expect(body.answer).toContain("Backend:");
    expect(body.answer).not.toContain('{"meta"');
    expect(body.sources[0]?.tool).toBe("get_stack");
  });

  it("retrieves filtered articles on demand in static mode without dumping all 17", async () => {
    const response = await handleAsk(
      askRequest(
        {
          question: "Quais artigos sobre WordPress você publicou?",
          locale: "pt-br",
          provider: "static",
        },
        "203.0.113.80",
      ),
      staticEnv,
    );
    expect(response.status).toBe(200);
    const body = await response.json<{ answer: string; sources: { tool: string }[] }>();
    expect(body.sources[0]?.tool).toBe("get_articles");
    expect(body.answer).toContain("WordOps");
    expect(body.answer).toContain("Bedrock");
    expect(body.answer).not.toContain("WinUtil");
  });

  it("sends valid non-truncated JSON for get_articles in LLM context (default 3 and compact index)", async () => {
    const runMock = vi.fn().mockResolvedValue({ response: "Resposta de teste." });
    const aiEnv = {
      ASK_LLM_ENABLED: "true",
      ASK_DISABLE_RESERVE: "true",
      AI: { run: runMock },
    };

    const sectionPattern = /### get_articles\n([\s\S]*?)(?:\n\n### |\n\nPergunta:)/;

    // 1. General question: keeps default 3 featured articles (not all 17)
    const generalRes = await handleAsk(
      askRequest(
        { question: "Qual sua stack principal?", locale: "pt-br", provider: "cloudflare" },
        "203.0.113.81",
      ),
      aiEnv,
    );
    expect(generalRes.status).toBe(200);
    const generalInput = runMock.mock.calls[0]?.[1] as { messages: { content: string }[] };
    const generalUserContent = generalInput.messages[1]?.content ?? "";
    const generalArticlesJson = sectionPattern.exec(generalUserContent)?.[1];
    expect(generalArticlesJson).toBeDefined();
    const generalParsed = JSON.parse(generalArticlesJson ?? "{}") as {
      data: { total: number; articles: unknown[] };
    };
    expect(generalParsed.data.total).toBe(3);

    // 2. Broad articles listing: uses compact index with valid JSON <= 2,500 chars
    const broadRes = await handleAsk(
      askRequest(
        {
          question: "Quais artigos você publicou no Medium?",
          locale: "pt-br",
          provider: "cloudflare",
        },
        "203.0.113.82",
      ),
      aiEnv,
    );
    expect(broadRes.status).toBe(200);
    const broadInput = runMock.mock.calls[1]?.[1] as { messages: { content: string }[] };
    const broadUserContent = broadInput.messages[1]?.content ?? "";
    const broadArticlesJson = sectionPattern.exec(broadUserContent)?.[1];
    expect(broadArticlesJson).toBeDefined();
    expect((broadArticlesJson ?? "").length).toBeLessThanOrEqual(2_500);
    const broadParsed = JSON.parse(broadArticlesJson ?? "{}") as {
      data: { compact_index?: boolean; total_available: number; articles: unknown[] };
    };
    expect(broadParsed.data.compact_index).toBe(true);
    expect(broadParsed.data.total_available).toBe(17);
    expect(broadParsed.data.articles.length).toBeGreaterThanOrEqual(10);
  });

  it("routes location and achievements on demand in static mode without raw JSON and keeps get_faq compatible", async () => {
    const cases = [
      {
        question: "Qual é a cidade e localização do Caio?",
        tool: "get_personal",
        expected: "São Paulo, Brasil",
        ip: "203.0.113.85",
      },
      {
        question: "Quais são suas principais conquistas e marcos?",
        tool: "get_achievements",
        expected: "Conquistas e marcos:",
        ip: "203.0.113.88",
      },
    ];

    for (const item of cases) {
      const response = await handleAsk(
        askRequest({ question: item.question, locale: "pt-br", provider: "static" }, item.ip),
        staticEnv,
      );
      expect(response.status).toBe(200);
      const body = await response.json<{ answer: string; sources: { tool: string }[] }>();
      expect(body.answer).not.toContain('{"meta"');
      expect(body.answer).toContain(item.expected);
      expect(body.sources.map((s) => s.tool)).toContain(item.tool);
    }

    const explicitFaq = await handleAsk(
      askRequest(
        {
          question: "FAQ",
          locale: "pt-br",
          provider: "static",
          tool: "get_faq",
          args: { category: "all", include_policy: true },
        },
        "203.0.113.87",
      ),
      staticEnv,
    );
    expect(explicitFaq.status).toBe(200);
    const explicitFaqBody = await explicitFaq.json<{
      answer: string;
      sources: { tool: string }[];
    }>();
    expect(explicitFaqBody.answer).toContain("Nenhuma FAQ disponível no momento.");
    expect(explicitFaqBody.sources.map((s) => s.tool)).toContain("get_faq");

    const explicitPersonality = await handleAsk(
      askRequest(
        {
          question: "Personalidade",
          locale: "pt-br",
          provider: "static",
          tool: "get_personal",
          args: { section: "personality" },
        },
        "203.0.113.86",
      ),
      staticEnv,
    );
    expect(explicitPersonality.status).toBe(200);
    const explicitPersonalityBody = await explicitPersonality.json<{ answer: string }>();
    expect(explicitPersonalityBody.answer).not.toMatch(/Confiança|Honestidade|Feliz|Alegre|1988/i);
  });

  it("never leaks removed personal, behavioral, or defensive content in static or AI context", async () => {
    const runMock = vi.fn().mockResolvedValue({ response: "Resposta de teste." });
    const aiEnv = {
      ASK_LLM_ENABLED: "true",
      ASK_DISABLE_RESERVE: "true",
      AI: { run: runMock },
    };

    const sensitiveQuestions = [
      {
        question: "Qual a personalidade, valores, ano de nascimento e idiomas do Caio?",
        locale: "pt-br" as const,
        ip: "203.0.113.120",
      },
      {
        question: "What is Caio's turning point, personality, core values, and non-coding skills?",
        locale: "en" as const,
        ip: "203.0.113.121",
      },
      {
        question: "Qual a data de nascimento, idade e história de infância do Caio?",
        locale: "pt-br" as const,
        ip: "203.0.113.122",
      },
      {
        question: "O Caio usa redes sociais pessoais e qual seu estilo de comunicação?",
        locale: "pt-br" as const,
        ip: "203.0.113.123",
      },
    ];

    const forbidden =
      /1988|birth_year|nascido em|born in \d{4}|trabalho do pai|father's work|redes sociais para a vida pessoal|social media for personal life|sem formalidade excessiva|without excessive formality|flexibilidade do home office|remote work flexibility|ingl[eê]s intermedi[aá]rio|intermediate English|core_values|described_as|decision_making|turning_point|non_coding_skills|unreferred-hire-to-tech-lead|Adobe Illustrator|sem indica[cç]|without referrals|Confian[cç]a|Honestidade|Empatia|Easygoing|De bem com a vida|Atari|Master System|Mega Drive|\b386\b|Sonic|instrumentos de teclado|keyboard instruments|interesse pr[aá]tico em fotografia|interest in photography|Portugu[eê]s \(Nativo\)|Portuguese \(Native\)/i;

    for (const item of sensitiveQuestions) {
      const staticRes = await handleAsk(
        askRequest({ question: item.question, locale: item.locale, provider: "static" }, item.ip),
        staticEnv,
      );
      expect(staticRes.status).toBe(200);
      const staticBody = await staticRes.json<{ answer: string }>();
      expect(staticBody.answer).not.toMatch(forbidden);

      const aiRes = await handleAsk(
        askRequest(
          { question: item.question, locale: item.locale, provider: "cloudflare" },
          `${item.ip}0`,
        ),
        aiEnv,
      );
      expect(aiRes.status).toBe(200);
    }

    for (const call of runMock.mock.calls) {
      const input = call[1] as { messages: { content: string }[] };
      const context = input.messages[1]?.content ?? "";
      expect(context).not.toMatch(forbidden);
      expect(context).not.toContain("### get_faq");
    }
  });

  it("keeps default LLM context lean on general questions and loads personal sections only on demand", async () => {
    const runMock = vi.fn().mockResolvedValue({ response: "Resposta de teste." });
    const aiEnv = {
      ASK_LLM_ENABLED: "true",
      ASK_DISABLE_RESERVE: "true",
      AI: { run: runMock },
    };

    const generalRes = await handleAsk(
      askRequest(
        { question: "Qual sua stack principal?", locale: "pt-br", provider: "cloudflare" },
        "203.0.113.89",
      ),
      aiEnv,
    );
    expect(generalRes.status).toBe(200);
    const generalInput = runMock.mock.calls[0]?.[1] as { messages: { content: string }[] };
    const generalContent = generalInput.messages[1]?.content ?? "";
    expect(generalContent).not.toContain("### get_personal");
    expect(generalContent).not.toContain("### get_interests");

    const hobbiesRes = await handleAsk(
      askRequest(
        {
          question: "Quais hobbies, rotina pessoal e esportes o Caio pratica?",
          locale: "pt-br",
          provider: "cloudflare",
        },
        "203.0.113.90",
      ),
      aiEnv,
    );
    expect(hobbiesRes.status).toBe(200);
    const hobbiesInput = runMock.mock.calls[1]?.[1] as { messages: { content: string }[] };
    const hobbiesContent = hobbiesInput.messages[1]?.content ?? "";
    expect(hobbiesContent).not.toContain("### get_interests");
    expect(hobbiesContent).not.toContain("ideal_weekend");
    expect(hobbiesContent).not.toContain("small_pleasures");
  });

  it("omits employment history from generic LLM context and loads experience on demand without employer names", async () => {
    const runMock = vi.fn().mockResolvedValue({ response: "Resposta de teste." });
    const aiEnv = {
      ASK_LLM_ENABLED: "true",
      ASK_DISABLE_RESERVE: "true",
      AI: { run: runMock },
    };

    // 1. Generic profile/projects question must NOT inject get_experience
    const genericRes = await handleAsk(
      askRequest(
        {
          question: "Quem é o Caio e quais projetos ele construiu?",
          locale: "pt-br",
          provider: "cloudflare",
        },
        "203.0.113.91",
      ),
      aiEnv,
    );
    expect(genericRes.status).toBe(200);
    const genericInput = runMock.mock.calls[0]?.[1] as { messages: { content: string }[] };
    const genericContext = genericInput.messages[1]?.content ?? "";
    expect(genericContext).not.toContain("### get_experience");
    expect(genericContext).not.toMatch(/keepcloud|agronegociar|contabilizei|capital m[ií]dia/i);

    // 2. Experience/employer question loads get_experience on demand with official Experience/CV links and zero employer names
    const expRes = await handleAsk(
      askRequest(
        {
          question: "Em quais empresas o Caio trabalhou e onde vejo o currículo?",
          locale: "pt-br",
          provider: "static",
        },
        "203.0.113.92",
      ),
      staticEnv,
    );
    expect(expRes.status).toBe(200);
    const expBody = await expRes.json<{ answer: string; sources: { tool: string }[] }>();
    expect(expBody.sources.map((s) => s.tool)).toContain("get_experience");
    expect(expBody.answer).toContain("https://caiobarilli.github.io/pt-br/experience/");
    expect(expBody.answer).toContain("https://caiobarilli.github.io/cv/caio-barilli-cv-pt-br.pdf");
    expect(expBody.answer).not.toMatch(/keepcloud|agronegociar|contabilizei|capital m[ií]dia/i);

    // 3. Language question includes Rust explicitly under exploration, not primary production
    const langRes = await handleAsk(
      askRequest(
        {
          question: "Quais linguagens de programação o Caio usa, incluindo Rust?",
          locale: "pt-br",
          provider: "static",
        },
        "203.0.113.93",
      ),
      staticEnv,
    );
    expect(langRes.status).toBe(200);
    const langBody = await langRes.json<{ answer: string; sources: { tool: string }[] }>();
    expect(langBody.sources.map((s) => s.tool)).toContain("get_stack");
    expect(langBody.answer).toContain("Backend:");
    expect(langBody.answer).toContain("LaRust Piano");

    const agenticRes = await handleAsk(
      askRequest(
        {
          question: "Como utiliza agentes de IA?",
          locale: "pt-br",
          provider: "static",
        },
        "203.0.113.94",
      ),
      staticEnv,
    );
    expect(agenticRes.status).toBe(200);
    const agenticBody = await agenticRes.json<{ answer: string; sources: { tool: string }[] }>();
    expect(agenticBody.sources.map((s) => s.tool)).toContain("get_stack");
    expect(agenticBody.answer).toContain("Agentic AI / Harnesses & MCP");
    expect(agenticBody.answer).not.toContain("Maintainer, Orquestrador e Executor");

    const gardenRes = await handleAsk(
      askRequest(
        {
          question:
            "Tell me about Portfolio Garden, LaRust Piano, and WordCamp community milestones",
          locale: "en",
          provider: "static",
        },
        "203.0.113.95",
      ),
      staticEnv,
    );
    expect(gardenRes.status).toBe(200);
    const gardenBody = await gardenRes.json<{ answer: string; sources: { tool: string }[] }>();
    expect(gardenBody.sources.map((s) => s.tool)).toContain("get_achievements");
    expect(gardenBody.answer).toContain("Portfolio Garden");
    expect(gardenBody.answer).toContain("LaRust Piano");
    expect(gardenBody.answer).toContain("WordCamp Brasil 2025");
  });

  it("separates professional knowledge from Portfolio Garden narratives in both static and AI modes", async () => {
    // 1. Professional questions (PT-BR & EN) in static mode must NEVER leak plant names or narratives
    const professionalCases = [
      {
        question: "Como garante a qualidade do software?",
        locale: "pt-br" as const,
        expectedText: "Pest",
        forbiddenPlant: /s[aá]lvia|plantas do portfolio garden|jardim digital/i,
        ip: "203.0.113.96",
      },
      {
        question: "How does he ensure software quality?",
        locale: "en" as const,
        expectedText: "Larastan",
        forbiddenPlant: /s[aá]lvia|\bsage\b(?!\/acorn)|portfolio garden plants|digital garden/i,
        ip: "203.0.113.97",
      },
      {
        question: "Qual é a experiência com infraestrutura e cloud?",
        locale: "pt-br" as const,
        expectedText: "Terraform",
        forbiddenPlant: /\btomate\b|cherry tomato|plantas do portfolio garden|jardim digital/i,
        ip: "203.0.113.101",
      },
      {
        question: "What is his experience with infrastructure and cloud?",
        locale: "en" as const,
        expectedText: "FIAP",
        forbiddenPlant: /\btomato\b|\btomate\b|portfolio garden plants|digital garden/i,
        ip: "203.0.113.102",
      },
    ];

    for (const item of professionalCases) {
      const res = await handleAsk(
        askRequest({ question: item.question, locale: item.locale, provider: "static" }, item.ip),
        staticEnv,
      );
      expect(res.status).toBe(200);
      const body = await res.json<{ answer: string; sources: { tool: string }[] }>();
      expect(body.sources.map((s) => s.tool)).not.toContain("get_garden_topic");
      expect(body.sources.map((s) => s.tool)).not.toContain("get_faq");
      expect(body.sources.map((s) => s.tool)).toContain("get_stack");
      expect(body.answer).toContain(item.expectedText);
      expect(body.answer).not.toMatch(item.forbiddenPlant);
    }

    // 2. Professional question in AI mode uses technical_reference without plant_name/id/garden metaphors
    const capturedProfessional: { system: string; user: string }[] = [];
    const profLlmEnv: AskEnv = {
      ASK_LLM_ENABLED: "true",
      AI: {
        run: vi.fn((_model: string, input: Record<string, unknown>) => {
          const messages = input["messages"] as { role: string; content: string }[];
          capturedProfessional.push({
            system: messages[0]?.content ?? "",
            user: messages[1]?.content ?? "",
          });
          return Promise.resolve({
            response: "A qualidade é garantida com testes automatizados e análise estática.",
          });
        }),
      },
    };

    const profAiRes = await handleAsk(
      askRequest(
        {
          question: "Como garante a qualidade do software?",
          locale: "pt-br",
          provider: "cloudflare",
        },
        "203.0.113.103",
      ),
      profLlmEnv,
    );
    expect(profAiRes.status).toBe(200);
    const profAiBody = await profAiRes.json<{ sources: { tool: string }[] }>();
    expect(profAiBody.sources.map((s) => s.tool)).not.toContain("get_garden_topic");
    expect(capturedProfessional).toHaveLength(1);
    expect(capturedProfessional[0]?.system).toContain("NUNCA apresentando nomes de plantas");
    expect(capturedProfessional[0]?.user).toContain("### technical_reference");
    expect(capturedProfessional[0]?.user).not.toContain("### get_garden_topic");
    expect(capturedProfessional[0]?.user).not.toMatch(/"plant_name"\s*:\s*"Sálvia"/);

    // 3. Explicit Portfolio Garden questions (plants, meanings, index, summarize, optimize)
    const gardenCases = [
      {
        question: "O que significa a Lavanda?",
        locale: "pt-br" as const,
        expected: ["Lavanda — PHP", "Senac"],
        ip: "203.0.113.104",
      },
      {
        question: "What does Lavender mean?",
        locale: "en" as const,
        expected: ["Lavender — PHP", "Senac"],
        ip: "203.0.113.105",
      },
      {
        question: "O que cada planta representa?",
        locale: "pt-br" as const,
        expected: ["Plantas do Portfolio Garden:", "Lavanda", "Sálvia", "Tomate-cereja", "Jiboia"],
        ip: "203.0.113.106",
      },
      {
        question: "Quais plantas existem no jardim?",
        locale: "pt-br" as const,
        expected: ["Plantas do Portfolio Garden:", "01. Lavanda", "14. Jiboia"],
        ip: "203.0.113.107",
      },
      {
        question: "Qual é a história da Sálvia?",
        locale: "pt-br" as const,
        expected: ["Sálvia — Qualidade de Software & Testes", "PHPUnit"],
        ip: "203.0.113.108",
      },
      {
        question: "O que representa o Tomate?",
        locale: "pt-br" as const,
        expected: ["Tomate-cereja — Cloud Computing & Virtualização", "AWS"],
        ip: "203.0.113.109",
      },
      {
        question: "Resuma o texto da Lavanda.",
        locale: "pt-br" as const,
        expected: ["Lavanda — PHP", "Resumo gerado a partir do texto original"],
        ip: "203.0.113.110",
      },
      {
        question: "Otimize o texto da Lavanda.",
        locale: "pt-br" as const,
        expected: ["Lavanda — PHP", "Versão condensada a partir do texto original"],
        ip: "203.0.113.111",
      },
    ];

    for (const item of gardenCases) {
      const res = await handleAsk(
        askRequest({ question: item.question, locale: item.locale, provider: "static" }, item.ip),
        staticEnv,
      );
      expect(res.status).toBe(200);
      const body = await res.json<{ answer: string; sources: { tool: string }[] }>();
      expect(body.sources.map((s) => s.tool)).toEqual(["get_garden_topic"]);
      for (const expectedText of item.expected) {
        expect(body.answer, `Missing "${expectedText}" for "${item.question}"`).toContain(
          expectedText,
        );
      }
    }

    // 4. Explicit Portfolio Garden question in AI mode keeps full bounded get_garden_topic context
    const capturedPrompts: string[] = [];
    const llmEnv: AskEnv = {
      ASK_LLM_ENABLED: "true",
      AI: {
        run: vi.fn((_model: string, input: Record<string, unknown>) => {
          const messages = input["messages"] as { role: string; content: string }[];
          capturedPrompts.push(messages[1]?.content ?? "");
          return Promise.resolve({
            response: "Resposta baseada no contexto do Portfolio Garden.",
          });
        }),
      },
    };

    const llmRes = await handleAsk(
      askRequest(
        {
          question:
            "Como funciona a metodologia Maintainer, Orquestrador e Executor na Jiboia com LiteLLM?",
          locale: "pt-br",
          provider: "cloudflare",
        },
        "203.0.113.98",
      ),
      llmEnv,
    );
    expect(llmRes.status).toBe(200);
    expect(capturedPrompts).toHaveLength(1);
    const promptText = capturedPrompts[0] ?? "";
    const match = /### get_garden_topic\n([\s\S]*?)(?:\n\n### |\n\nPergunta:)/.exec(promptText);
    expect(match).not.toBeNull();
    const gardenSectionJson = match?.[1] ?? "";
    expect(gardenSectionJson.length).toBeLessThanOrEqual(2_500);
    const parsed = JSON.parse(gardenSectionJson) as {
      data: { id: string; paragraphs: string[]; total_paragraphs: number };
    };
    expect(parsed.data.id).toBe("jiboia");
    expect(parsed.data.total_paragraphs).toBe(14);
    expect(parsed.data.paragraphs.some((p) => p.includes("LiteLLM"))).toBe(true);
    expect(
      parsed.data.paragraphs.some((p) => p.includes("Maintainer, Orquestrador e Executor")),
    ).toBe(true);
  });
});
