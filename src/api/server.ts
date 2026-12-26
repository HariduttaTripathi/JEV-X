import { timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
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
import {
  benchmarkJavaScriptComparison,
  benchmarkJIRComparison,
} from "../compiler/benchmark/benchmark.js";
import { evaluateAcceptance } from "../compiler/optimizer/acceptance.js";
import { applyOptimizationPatch } from "../compiler/ai/patch.js";
import { compile } from "../compiler/compile.js";
import { lowerToJIR } from "../compiler/jir/lower.js";
import { buildCFG } from "../compiler/cfg/cfg.js";
import { buildSSA } from "../compiler/ssa/ssa.js";
import { verifyJIR } from "../compiler/optimizer/verifier.js";
import { optimizeSourceWithReport } from "../compiler/optimizer/pipeline.js";
import { generateJavaScript } from "../compiler/backend/javascript.js";
import { formatSourceDiagnostic } from "../compiler/diagnostics/source.js";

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

const sourceRequestSchema = z.object({
  request_id: z.string().min(1).max(128).optional(),
  source: z.string().min(1).max(1_000_000),
  allow_remote_ir: z.boolean().optional(),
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

function serializeCFG(graph: ReturnType<typeof buildCFG>): unknown {
  return {
    entryBlockId: graph.entryBlockId,
    exitBlockIds: graph.exitBlockIds,
    blocks: graph.blocks,
    edges: graph.edges,
    predecessors: graph.predecessors,
    successors: graph.successors,
    reachableBlockIds: graph.reachableBlockIds,
    unreachableBlockIds: graph.unreachableBlockIds,
  };
}

function serializeSSA(ssa: ReturnType<typeof buildSSA>): unknown {
  return {
    instructions: ssa.instructions,
    variableVersions: Object.fromEntries(ssa.variableVersions),
    phiNodes: ssa.phiNodes,
  };
}

async function queryPythonJson(args: string[]): Promise<unknown> {
  return new Promise((resolvePromise, rejectPromise) => {
    const aiServiceRoot = resolve(process.cwd(), "ai_service");
    const pythonPath = process.env.JEV_PYTHON_EXECUTABLE ?? "python";
    const child = spawn(
      pythonPath,
      ["-m", "jev_ai", ...args],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          PYTHONPATH: aiServiceRoot +
            (process.env.PYTHONPATH
              ? `${process.platform === "win32" ? ";" : ":"}${process.env.PYTHONPATH}`
              : ""),
        },
        windowsHide: true,
      },
    );
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      rejectPromise(new Error("Experiment query timed out."));
    }, 60_000);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
      if (stdout.length > 2 * 1024 * 1024) {
        child.kill();
        rejectPromise(new Error("Experiment query response was too large."));
      }
    });
    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      rejectPromise(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        rejectPromise(
          new Error(
            stderr.trim() ||
              "Experiment query process failed.",
          ),
        );
        return;
      }
      try {
        resolvePromise(JSON.parse(stdout) as unknown);
      } catch {
        rejectPromise(new Error("Experiment query returned invalid JSON."));
      }
    });
  });
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  expectedToken: string | undefined,
): Promise<void> {
  if (request.method === "GET") {
    let requestedPath: string;
    try {
      requestedPath =
        new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    } catch {
      sendJson(response, 400, { error: "Invalid request URL." });
      return;
    }

    const dashboardFiles: Record<string, string> = {
      "/": "index.html",
      "/dashboard": "index.html",
      "/dashboard/index.html": "index.html",
      "/dashboard/app.js": "app.js",
      "/dashboard/styles.css": "styles.css",
    };
    const dashboardFile = dashboardFiles[requestedPath];
    if (dashboardFile) {
      try {
        const filePath = resolve(process.cwd(), "dashboard", dashboardFile);
        const content = readFileSync(filePath);
        const extension = extname(filePath);
        const contentType =
          extension === ".html"
            ? "text/html; charset=utf-8"
            : extension === ".js"
              ? "text/javascript; charset=utf-8"
              : "text/css; charset=utf-8";
        response.writeHead(200, {
          "Content-Type": contentType,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy":
            "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'",
        });
        response.end(content);
      } catch {
        sendJson(response, 404, { error: "Dashboard asset not found." });
      }
      return;
    }
  }

  if (!isAuthorized(request, expectedToken)) {
    sendJson(response, 401, { error: "Unauthorized." });
    return;
  }
  let path: string;
  try {
    path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  } catch {
    sendJson(response, 400, { error: "Invalid request URL." });
    return;
  }

  if (request.method === "GET" && path === "/api/health") {
    sendJson(response, 200, {
      status: "ok",
      compiler: "jev-x",
      trustedCandidateGateway: true,
    });
    return;
  }
  if (
    request.method === "GET" &&
    (path === "/api/experiments" || path.startsWith("/api/experiments/"))
  ) {
    try {
      if (path === "/api/experiments") {
        const url = new URL(request.url ?? "/", "http://127.0.0.1");
        const rawLimit = url.searchParams.get("limit") ?? "50";
        const limit = Number(rawLimit);
        if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
          sendJson(response, 400, {
            error: "Experiment limit must be an integer between 1 and 1000.",
          });
          return;
        }
        const records = await queryPythonJson([
          "--experiments",
          String(limit),
        ]);
        sendJson(response, 200, { experiments: records });
        return;
      }

      const experimentId = decodeURIComponent(path.slice("/api/experiments/".length));
      if (!experimentId || experimentId.length > 64) {
        sendJson(response, 400, { error: "Invalid experiment ID." });
        return;
      }
      const record = await queryPythonJson([
        "--experiment",
        experimentId,
      ]);
      if (record === null) {
        sendJson(response, 404, { error: "Experiment not found." });
        return;
      }
      sendJson(response, 200, record);
    } catch (error) {
      sendJson(response, 503, {
        error:
          error instanceof Error
            ? error.message
            : "Experiment store is unavailable.",
      });
    }
    return;
  }
  if (request.method === "GET") {
    sendJson(response, 404, { error: "Not found." });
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

  if (
    path !== "/api/compile" &&
    path !== "/api/optimize" &&
    path !== "/api/ai/evaluate-candidate" &&
    path !== "/api/ai/benchmark-candidate" &&
    path !== "/api/benchmark/javascript"
  ) {
    sendJson(response, 404, { error: "Not found." });
    return;
  }

  try {
    const body = await readJsonBody(request);
    if (path === "/api/compile" || path === "/api/optimize") {
      const parsed = sourceRequestSchema.safeParse(body);
      if (!parsed.success) {
        sendJson(response, 400, {
          error: "Invalid source request.",
          issues: formatZodIssues(parsed.error),
        });
        return;
      }

      try {
        if (path === "/api/compile") {
          const ast = compile(parsed.data.source);
          const jir = lowerToJIR(ast);
          const verification = verifyJIR(jir, {
            allowMultipleDefinitions: true,
          });
          const cfg = buildCFG(jir.instructions);
          let ssa: unknown = null;
          try {
            ssa = serializeSSA(buildSSA(jir));
          } catch {
            ssa = null;
          }
          sendJson(response, 200, {
            request_id: parsed.data.request_id ?? null,
            ast,
            jir,
            cfg: serializeCFG(cfg),
            ssa,
            verification,
            javascript: verification.valid ? generateJavaScript(jir) : null,
          });
          return;
        }

        const result = optimizeSourceWithReport(parsed.data.source);
        sendJson(response, 200, {
          request_id: parsed.data.request_id ?? null,
          original: result.original,
          optimized: result.optimized,
          accepted: result.accepted,
          reason: result.reason,
          applied_passes: result.appliedPasses,
          statistics: result.statistics,
          report: result.report,
          cfg: serializeCFG(buildCFG(result.optimized.instructions)),
        });
        return;
      } catch (error) {
        const diagnostic = formatSourceDiagnostic(
          parsed.data.source,
          error,
        );
        sendJson(response, 422, {
          error:
            diagnostic.message || "Source compilation failed.",
          diagnostic,
        });
        return;
      }
    }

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

    if (path === "/api/benchmark/javascript") {
      const parsed = benchmarkRequestSchema.safeParse(body);
      if (!parsed.success) {
        sendJson(response, 400, {
          error: "Invalid JavaScript benchmark request.",
          issues: formatZodIssues(parsed.error),
        });
        return;
      }
      const baselineAcceptance = evaluateAcceptance(
        parsed.data.program,
        parsed.data.candidate_program,
      );
      if (!baselineAcceptance.accepted) {
        sendJson(response, 422, {
          error: "Only verified, equivalent candidates may be benchmarked.",
        });
        return;
      }
      const comparison = benchmarkJavaScriptComparison(
        parsed.data.program,
        parsed.data.candidate_program,
        { iterations: 100, samples: 7, warmupIterations: 100 },
      );
      sendJson(response, 200, {
        baseline_ms: comparison.baselineMs,
        candidate_ms: comparison.candidateMs,
        median_improvement_percentage:
          comparison.medianImprovementPercentage,
        candidate_wins: comparison.candidateWins,
        candidate_win_rate: comparison.candidateWinRate,
        baseline_code_size_bytes: comparison.baselineCodeSizeBytes,
        candidate_code_size_bytes: comparison.candidateCodeSizeBytes,
        meets_acceptance_criteria: comparison.meetsAcceptanceCriteria,
        acceptance_reason: comparison.acceptanceReason,
        methodology: comparison.methodology,
        coefficient_of_variation: comparison.coefficientOfVariation,
        outlier_count: comparison.outlierCount,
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
      candidate_wins: comparison.candidateWins,
      candidate_win_rate: comparison.candidateWinRate,
      meets_acceptance_criteria: comparison.meetsAcceptanceCriteria,
      acceptance_reason: comparison.acceptanceReason,
      methodology: `${comparison.methodology} ${comparison.baseline.samples} samples, ${comparison.baseline.iterations} iterations per sample.`,
      coefficient_of_variation: comparison.coefficientOfVariation,
      outlier_count: comparison.outlierCount,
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
