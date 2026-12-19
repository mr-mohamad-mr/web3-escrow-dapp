// solidity-coverage settings (run with `npm run coverage`).
module.exports = {
  skipFiles: ["test/"], // the re-entrancy attacker is a test helper, not product code
  istanbulReporter: ["html", "lcov", "text", "json-summary"],
};
