const { expect } = require("chai");
const lib = require("../lib/escrow");

describe("deadline helpers", () => {
  const nowSec = () => Math.floor(Date.now() / 1000);

  it("deadlineTimestamp adds whole and fractional days to now", () => {
    const before = nowSec();
    const oneDay = lib.deadlineTimestamp(1);
    const halfDay = lib.deadlineTimestamp(0.5);
    const after = nowSec();
    expect(oneDay).to.be.within(before + 86400, after + 86400);
    expect(halfDay).to.be.within(before + 43200, after + 43200);
  });

  it("resolveDeadline prefers an absolute deadline and floors it", () => {
    expect(lib.resolveDeadline({ deadline: 1900000000, deadlineDays: 3 })).to.equal(1900000000);
    expect(lib.resolveDeadline({ deadline: "1900000000.9" })).to.equal(1900000000);
  });

  it("resolveDeadline treats deadline 0 as explicit, not missing", () => {
    expect(lib.resolveDeadline({ deadline: 0, deadlineDays: 3 })).to.equal(0);
  });

  it("resolveDeadline defaults to 7 days when nothing is given", () => {
    const before = nowSec();
    const d = lib.resolveDeadline({});
    const after = nowSec();
    expect(d).to.be.within(before + 7 * 86400, after + 7 * 86400);
    expect(lib.resolveDeadline({ deadline: null, deadlineDays: 2 })).to.be.within(
      before + 2 * 86400,
      nowSec() + 2 * 86400
    );
  });
});
