#!/usr/bin/env node
// Fails CI when contract coverage drops below the floor.
// Reads coverage/coverage-summary.json written by `npx hardhat coverage`.
const fs = require("fs");
const path = require("path");

const FLOOR = { lines: 98, statements: 98, functions: 100, branches: 85 };

const file = path.join(__dirname, "..", "coverage", "coverage-summary.json");
const { total } = JSON.parse(fs.readFileSync(file, "utf8"));
let ok = true;
for (const [metric, min] of Object.entries(FLOOR)) {
  const pct = total[metric].pct;
  const pass = pct >= min;
  ok = ok && pass;
  console.log(`${pass ? "ok  " : "FAIL"} ${metric.padEnd(10)} ${pct.toFixed(2)}% (floor ${min}%)`);
}
process.exit(ok ? 0 : 1);
