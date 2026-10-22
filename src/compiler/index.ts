
import { optimizeSourceWithReport } from "./optimizer/pipeline.js";
import { formatOptimizationReport } from "./diagnostics/report.js";
import { formatOptimizationStatistics } from "./diagnostics/statistics.js";

const source = `
let x = 10 + 20;
return x;
`;

const result = optimizeSourceWithReport(source);

console.log("\n========== SOURCE PROGRAM ==========");
console.log(source);

console.log("\n========== ORIGINAL JIR ==========");
console.dir(result.original, { depth: null });

console.log("\n========== OPTIMIZED JIR ==========");
console.dir(result.optimized, { depth: null });

console.log("\n========== OPTIMIZATION REPORT ==========");
console.log(formatOptimizationReport(result.report));

console.log("\n========== OPTIMIZATION STATISTICS ==========");
console.log(formatOptimizationStatistics(result.statistics));



