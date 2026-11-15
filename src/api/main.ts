import { createCompilerApiServer } from "./server.js";

const host = process.env.JEV_API_HOST ?? "127.0.0.1";
const port = Number(process.env.JEV_API_PORT ?? "8000");
const token = process.env.JEV_COMPILER_API_TOKEN;
const isLoopback = host === "localhost" || host === "127.0.0.1" || host === "::1";

if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error("JEV_API_PORT must be an integer between 1 and 65535.");
}
if (!isLoopback && !token) {
  throw new Error(
    "JEV_COMPILER_API_TOKEN is required when the compiler API binds to a non-loopback host.",
  );
}

const server = createCompilerApiServer(token);
server.listen(port, host, () => {
  console.log(`JEV-X compiler API listening on ${host}:${port}.`);
});

server.on("error", (error: NodeJS.ErrnoException) => {
  console.error(`JEV-X compiler API failed to start (${error.code ?? error.name}).`);
  process.exitCode = 1;
});

process.once("SIGINT", () => {
  server.close((error) => {
    if (error) {
      console.error(`JEV-X compiler API shutdown failed (${error.name}).`);
      process.exitCode = 1;
    }
  });
});
