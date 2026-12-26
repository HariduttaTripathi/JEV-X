import { afterEach, describe, expect, it } from "vitest";
import type { AddressInfo, Server } from "node:net";

import { createCompilerApiServer } from "../../src/api/server.js";
import type { Instruction, JIRProgram } from "../../src/compiler/jir/instruction.js";

const servers: Server[] = [];

async function withServer(
  token: string | undefined,
  callback: (baseUrl: string) => Promise<void>,
): Promise<void> {
  const server = createCompilerApiServer(token);
  servers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address() as AddressInfo | null;
  if (!address) {
    throw new Error("Compiler API did not bind to a TCP address.");
  }
  await callback(`http://127.0.0.1:${address.port}`);
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => {
            if (error) {
              reject(error);
            } else {
              resolve();
            }
          });
        }),
    ),
  );
});

async function postJson(
  baseUrl: string,
  path: string,
  body: unknown,
  token?: string,
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function constantAddition(): Instruction {
  return {
    type: "Binary",
    result: "%t1",
    operator: "+",
    left: { type: "Constant", value: 2 },
    right: { type: "Constant", value: 3 },
  };
}

function evaluationRequest(): {
  request_id: string;
  program: JIRProgram;
  cfg: null;
  ssa: null;
  analyses: null;
  patch: unknown;
} {
  const expected = constantAddition();
  return {
    request_id: "api-test",
    program: {
      instructions: [
        expected,
        { type: "Return", value: { type: "Variable", name: "%t1" } },
      ],
    },
    cfg: null,
    ssa: null,
    analyses: null,
    patch: {
      schema_version: "1.0",
      candidate_id: "api-candidate",
      target_block: "B1",
      transformation_name: "constant_folding",
      preconditions: [
        {
          kind: "instruction_matches",
          instruction_index: 0,
          expected_instruction: expected,
        },
      ],
      changes: [
        {
          action: "replace_instruction",
          instruction_index: 0,
          expected_instruction: expected,
          replacement_instruction: {
            type: "Assign",
            variable: "%t1",
            value: { type: "Constant", value: 5 },
          },
        },
      ],
      expected_effect: "Fold the constant binary operation.",
      explanation: "The result is always five.",
      confidence: 1,
    },
  };
}

describe("compiler API", () => {
  it("serves the local dashboard assets", async () => {
    await withServer(undefined, async (baseUrl) => {
      const page = await fetch(`${baseUrl}/dashboard`);
      const script = await fetch(`${baseUrl}/dashboard/app.js`);
      expect(page.status).toBe(200);
      expect(page.headers.get("content-type")).toContain("text/html");
      expect(await page.text()).toContain("JEV-X Compiler Dashboard");
      expect(script.status).toBe(200);
      expect(script.headers.get("content-type")).toContain("text/javascript");
      const scriptText = await script.text();
      expect(scriptText).toContain("Authorization");
      expect(scriptText).toContain("sessionStorage");
    });
  });

  it("reports compiler health", async () => {
    await withServer(undefined, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/health`);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        status: "ok",
        compiler: "jev-x",
        trustedCandidateGateway: true,
      });
    });
  });

  it("queries the Python mock experiment store through the live API", async () => {
    await withServer(undefined, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/experiments?limit=5`);
      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.experiments).toBeInstanceOf(Array);
    });
  }, 90_000);

  it("returns source diagnostics for invalid syntax", async () => {
    await withServer(undefined, async (baseUrl) => {
      const response = await postJson(baseUrl, "/api/compile", {
        source: "let x 10;",
      });
      const body = await response.json();

      expect(response.status).toBe(422);
      expect(body.diagnostic.line).toBe(1);
      expect(body.diagnostic.column).toBeGreaterThan(0);
      expect(body.diagnostic.caret).toContain("^");
    });
  });

  it("compiles source and exposes JIR and CFG information", async () => {
    await withServer(undefined, async (baseUrl) => {
      const response = await postJson(baseUrl, "/api/compile", {
        request_id: "compile-test",
        source: "let x = 10 + 20;\nreturn x;",
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.request_id).toBe("compile-test");
      expect(body.verification.valid).toBe(true);
      expect(body.jir.instructions).toHaveLength(3);
      expect(body.cfg.entryBlockId).toBeTruthy();
      expect(body.cfg.reachableBlockIds).toHaveLength(1);
      expect(body.cfg.unreachableBlockIds).toEqual([]);
    });
  });

  it("returns an optimized compiler result", async () => {
    await withServer(undefined, async (baseUrl) => {
      const response = await postJson(baseUrl, "/api/optimize", {
        source: "let x = 10 + 20;\nreturn x;",
      });
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.accepted).toBe(true);
      expect(body.optimized.instructions.length).toBeLessThanOrEqual(
        body.original.instructions.length,
      );
      expect(body.report.accepted).toBe(true);
    });
  });

  it("benchmarks generated JavaScript candidates", async () => {
    await withServer(undefined, async (baseUrl) => {
      const response = await postJson(
        baseUrl,
        "/api/benchmark/javascript",
        {
          request_id: "javascript-benchmark",
          program: {
            instructions: [
              {
                type: "Binary",
                result: "%t1",
                operator: "+",
                left: { type: "Constant", value: 10 },
                right: { type: "Constant", value: 20 },
              },
              { type: "Return", value: { type: "Variable", name: "%t1" } },
            ],
          },
          candidate_program: {
            instructions: [
              { type: "Return", value: { type: "Constant", value: 30 } },
            ],
          },
        },
      );
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.baseline_ms).toBeGreaterThanOrEqual(0);
      expect(body.candidate_ms).toBeGreaterThanOrEqual(0);
      expect(body.baseline_code_size_bytes).toBeGreaterThan(0);
      expect(body.candidate_code_size_bytes).toBeGreaterThan(0);
    });
  });

  it("applies and verifies a controlled candidate patch", async () => {
    await withServer(undefined, async (baseUrl) => {
      const response = await postJson(
        baseUrl,
        "/api/ai/evaluate-candidate",
        evaluationRequest(),
      );
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body).toMatchObject({
        applied: true,
        verified: true,
        equivalent: true,
        candidate_program: {
          instructions: [
            {
              type: "Assign",
              variable: "%t1",
              value: { type: "Constant", value: 5 },
            },
            {
              type: "Return",
              value: { type: "Variable", name: "%t1" },
            },
          ],
        },
        errors: [],
      });
    });
  });

  it("benchmarks only verified equivalent candidates", async () => {
    await withServer(undefined, async (baseUrl) => {
      const baseline: JIRProgram = {
        instructions: [
          constantAddition(),
          { type: "Return", value: { type: "Variable", name: "%t1" } },
        ],
      };
      const candidate: JIRProgram = {
        instructions: [
          {
            type: "Assign",
            variable: "%t1",
            value: { type: "Constant", value: 5 },
          },
          { type: "Return", value: { type: "Variable", name: "%t1" } },
        ],
      };
      const response = await postJson(
        baseUrl,
        "/api/ai/benchmark-candidate",
        {
          request_id: "api-benchmark",
          program: baseline,
          candidate_program: candidate,
        },
      );
      const body = await response.json();

      expect(response.status).toBe(200);
      expect(body.baseline_ms).toBeGreaterThanOrEqual(0);
      expect(body.candidate_ms).toBeGreaterThanOrEqual(0);
      expect(body.beneficial).toBe(body.candidate_ms < body.baseline_ms);
      expect(body.methodology).toContain("Alternating paired");
    });
  });

  it("refuses to benchmark a non-equivalent candidate", async () => {
    await withServer(undefined, async (baseUrl) => {
      const response = await postJson(
        baseUrl,
        "/api/ai/benchmark-candidate",
        {
          request_id: "api-benchmark-invalid",
          program: {
            instructions: [
              { type: "Return", value: { type: "Constant", value: 5 } },
            ],
          },
          candidate_program: {
            instructions: [
              { type: "Return", value: { type: "Constant", value: 4 } },
            ],
          },
        },
      );

      expect(response.status).toBe(422);
      expect(await response.json()).toMatchObject({
        error: "Only verified, equivalent candidates may be benchmarked.",
      });
    });
  });

  it("enforces bearer authentication when configured", async () => {
    await withServer("api-secret", async (baseUrl) => {
      const denied = await postJson(
        baseUrl,
        "/api/ai/evaluate-candidate",
        evaluationRequest(),
      );
      const allowed = await postJson(
        baseUrl,
        "/api/ai/evaluate-candidate",
        evaluationRequest(),
        "api-secret",
      );

      expect(denied.status).toBe(401);
      expect(allowed.status).toBe(200);
    });
  });

  it("rejects malformed or oversized requests without echoing their body", async () => {
    await withServer(undefined, async (baseUrl) => {
      const malformed = await fetch(
        `${baseUrl}/api/ai/evaluate-candidate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: "{invalid-json",
        },
      );
      const oversized = await fetch(
        `${baseUrl}/api/ai/evaluate-candidate`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ secret: "not-reflected".repeat(200_000) }),
        },
      );
      const malformedBody = await malformed.text();
      const oversizedBody = await oversized.text();

      expect(malformed.status).toBe(400);
      expect(oversized.status).toBe(413);
      expect(malformedBody).not.toContain("invalid-json");
      expect(oversizedBody).not.toContain("not-reflected");
    });
  });
});
