export interface SourceDiagnostic {
  line: number;
  column: number;
  message: string;
  sourceLine?: string;
  caret: string;
}

export function formatSourceDiagnostic(
  source: string,
  error: unknown,
): SourceDiagnostic {
  const message =
    error instanceof Error ? error.message : String(error);
  const location = /at line (\d+), column (\d+)/.exec(message);
  const line = location ? Number(location[1]) : 1;
  const column = location ? Number(location[2]) : 1;
  const sourceLine = source.split(/\r?\n/)[line - 1];
  const caret = `${" ".repeat(Math.max(0, column - 1))}^`;

  return {
    line,
    column,
    message,
    sourceLine,
    caret,
  };
}
