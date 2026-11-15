import { timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { z } from "zod";

import {
  instructionSchema,
  patchSchema,
} from "../compiler/ai/patch.js";
import type { JIRProgram } from "../compiler/jir/instruction.js";
import { benchmarkJIRComparison } from "../compiler/benchmark/benchmark.js";
import { evaluateAcceptance } from "../compiler/optimizer/acceptance.js";
import { applyOptimizationPatch } from "../compiler/ai/patch.js";

const MAX_REQUEST_BYTES = 2 * 1024 * 1024;
const jirProgramSchema: z.ZodType<JIRProgram> = z.object({
  instructions: z.array(instructionSchema).max(100_000),
}).strict();

const optimizationEvaluationSchema = z.object({
  request_id: z.string().min(1).max(128),
  program: jirProgramSchema,
  cfg: z.unknown().nullable().optional(),
  ssa: jirProgramSchema.nullable().optional(),
  analyses: z.unknown().nullable().optional(),
  patch: patchSchema,
}).strict();

const benchmarkRequestSchema = z.object({
  request_id: z.string().min(1).max(128),
  program: jirProgramSchema,
  candidate_program: jirProgramSchema,
}).strict();

class RequestError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

function sendJson(
  response: ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(JSON.stringify(body));
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const contentLength = Number(request.headers["content-length"] ?? 0);
  if (
    Number.isFinite(contentLength) &&
    contentLength > MAX_REQUEST_BYTES
  ) {
    throw new RequestError(413, "Request body is too large.");
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of request) {
    const bytes = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_REQUEST_BYTES) {
      throw new RequestError(413, "Request body is too large.");
    }
    chunks.push(bytes);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch {
    throw new RequestError(400, "Request body must be valid JSON.");
  }
}

function isAuthorized(
  request: IncomingMessage,
  expectedToken: string | undefined,
): boolean {
  if (!expectedToken) {
    return true;
  }
  const authorization = request.headers.authorization;
  if (
    typeof authorization !== "string" ||
    !authorization.startsWith("Bearer ")
  ) {
    return false;
  }
  const provided = Buffer.from(authorization.slice("Bearer ".length));
  const expected = Buffer.from(expectedToken);
  return (
    provided.byteLength === expected.byteLength &&
    timingSafeEqual(provided, expected)
  );
}

function formatZodIssues(error: z.ZodError): string[] {
  return error.issues.slice(0, 20).map((issue) => {
    const path = issue.path.map(String).join(".");
    return `${path || "request"}: ${issue.message}`;
  });
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  expectedToken: string | undefined,
): Promise<void> {
  if (!isAuthorized(request, expectedToken)) {
    sendJson(response, 401, { error: "Unauthorized." });
    return;
  }
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Method not allowed." });
    return;
  }
  const contentType = request.headers["content-type"]?.split(";")[0]?.trim();
  if (contentType?.toLowerCase() !== "application/json") {
    sendJson(response, 415, { error: "Content-Type must be application/json." });
    return;
  }

  let path: string;
  try {
    path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  } catch {
    sendJson(response, 400, { error: "Invalid request URL." });
    return;
  }
  if (
    path !== "/api/ai/evaluate-candidate" &&
    path !== "/api/ai/benchmark-candidate"
  ) {
    sendJson(response, 404, { error: "Not found." });
    return;
  }

  try {
    const body = await readJsonBody(request);
    if (path === "/api/ai/evaluate-candidate") {
      const parsed = optimizationEvaluationSchema.safeParse(body);
      if (!parsed.success) {
        sendJson(response, 400, {
          error: "Invalid evaluation request.",
          issues: formatZodIssues(parsed.error),
        });
        return;
      }

      const result = applyOptimizationPatch(
        parsed.data.program,
        parsed.data.patch,
      );
      const acceptance = result.acceptance;
      const accepted = result.applied && Boolean(acceptance?.accepted);
      const reason = result.errors[0] ?? acceptance?.reason ??
        "Candidate did not pass the compiler acceptance gate.";
      sendJson(response, 200, {
        applied: accepted,
        verified: acceptance?.verified ?? false,
        equivalent: acceptance?.equivalent ?? false,
        candidate_program: result.candidate ?? null,
        reason,
        errors: accepted
          ? []
          : result.errors.length > 0
            ? result.errors
            : [reason],
      });
      return;
    }

    const parsed = benchmarkRequestSchema.safeParse(body);
    if (!parsed.success) {
      sendJson(response, 400, {
        error: "Invalid benchmark request.",
        issues: formatZodIssues(parsed.error),
      });
      return;
    }

    const baseline = parsed.data.program;
    const candidate = parsed.data.candidate_program;
    const acceptance = evaluateAcceptance(baseline, candidate);
    if (!acceptance.accepted) {
      sendJson(response, 422, {
        error: "Only verified, equivalent candidates may be benchmarked.",
      });
      return;
    }

    const comparison = benchmarkJIRComparison(baseline, candidate);
    sendJson(response, 200, {
      baseline_ms: comparison.baseline.executionTimeMs,
      candidate_ms: comparison.candidate.executionTimeMs,
      beneficial: comparison.beneficial,
      methodology: `${comparison.methodology} ${comparison.baseline.samples} samples, ${comparison.baseline.iterations} iterations per sample.`,
    });
  } catch (error) {
    if (error instanceof RequestError) {
      sendJson(response, error.statusCode, { error: error.message });
      return;
    }
    console.error(
      `Compiler API request failed (${error instanceof Error ? error.name : "unknown error"}).`,
    );
    sendJson(response, 500, { error: "Compiler API request failed." });
  }
}

export function createCompilerApiServer(
  expectedToken?: string,
): Server {
  return createServer((request, response) => {
    void handleRequest(request, response, expectedToken);
  });
}
