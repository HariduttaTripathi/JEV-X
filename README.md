# JEV-X

JEV-X is a research-oriented JevLang compiler prototype with a TypeScript frontend, JIR interpreter, deterministic optimization pipeline, and CFG/SSA analysis foundations.

## Current status

See [docs/implementation-status.md](./docs/implementation-status.md) for implemented, partial, and planned components. The JavaScript backend and AI patch workflow are implemented foundations. Persistent experiment querying, Node.js API/workers, and the dashboard remain planned; deployment is excluded from this roadmap.

## Development

Requires Node.js and npm.

```powershell
npm install
npm test
npm run typecheck
```

## API

Start the local compiler API:

```powershell
npm run api
```

Endpoints:

- `GET /api/health`
- `GET /api/experiments?limit=50`
- `GET /api/experiments/:id`
- `POST /api/compile`
- `POST /api/optimize`
- `POST /api/ai/evaluate-candidate`
- `POST /api/ai/benchmark-candidate`
- `POST /api/benchmark/javascript`

Invalid source requests return line, column, source text, and caret diagnostics.

Example compile request:

```json
{
  "request_id": "example-1",
  "source": "let x = 10 + 20;\nreturn x;"
}
```

Control-flow example:

```jev
let x = 0;
while (x < 3) {
  x = x + 1;
}
if (x == 3) {
  return x;
} else {
  return 0;
}
```

The API listens on `127.0.0.1:8000` by default. Set
`JEV_COMPILER_API_TOKEN` and use a bearer token for non-loopback bindings.

Open `http://127.0.0.1:8000/dashboard` for the local real-data dashboard.
