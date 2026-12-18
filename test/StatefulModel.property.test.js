const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, takeSnapshot } = require("@nomicfoundation/hardhat-network-helpers");
const fc = require("fast-check");

// Stateful, model-based property test.
//
// fast-check generates a random escrow (fee, 1-4 milestones of random wei
// amounts) and a random sequence of up to 24 calls, including calls from the
// wrong party and calls in the wrong state. Every call runs against the real
// contract and against a small reference model written from the README's
// rules. After each step the contract must agree with the model on:
//   - whether the call succeeded or reverted,
//   - the escrow status, every milestone status and releasedTotal,
//   - every party's pending withdrawal,
//   - the contract's ETH balance (value conservation).
//
// The model is an oracle, not a copy of the Solidity: it keeps its own
// books and only shares the documented fee formula. Failing runs shrink to a
// minimal call sequence and print the fast-check seed for replay.

const S = { Funded: 1, Delivered: 2, Disputed: 3, Released: 4, Refunded: 5, Resolved: 7 };
const M = { Pending: 0, Delivered: 1, Released: 2 };
const WEEK = 7 * 24 * 60 * 60;
const NUM_RUNS = Number(process.env.FC_RUNS || 30);
// Fixed seed keeps CI reproducible; set FC_SEED to explore new sequences.
const SEED = Number(process.env.FC_SEED || 20261218);

const ROLES = ["client", "freelancer", "arbiter", "outsider"];

// Each generated call is either "guided" (4 in 5) or "adversarial".
// A guided call is resolved against the current model state when it runs:
// the right caller and, if one exists, a milestone index that the rules
// allow. That only picks inputs; the model still decides independently
// whether the contract must accept the call. Adversarial calls keep a random
// caller and a random (possibly out-of-range) index, to exercise reverts.
const RIGHT = {
  deliver: "freelancer",
  release: "client",
  revise: "client",
  dispute: null, // client or freelancer
  resolve: "arbiter",
  refund: "client",
  withdraw: null, // anyone with a credit
};
const callArb = (kind, extra = {}) =>
  fc.record({
    kind: fc.constant(kind),
    adversarial: fc.oneof({ arbitrary: fc.constant(false), weight: 4 }, { arbitrary: fc.constant(true), weight: 1 }),
    who: fc.constantFrom(...ROLES, "fee"),
    pick: fc.nat(1_000),
    ...extra,
  });

const actionArb = fc.oneof(
  { arbitrary: callArb("deliver"), weight: 5 },
  { arbitrary: callArb("release"), weight: 5 },
  { arbitrary: callArb("revise"), weight: 1 },
  { arbitrary: callArb("dispute"), weight: 1 },
  {
    arbitrary: callArb("resolve", {
      share: fc.oneof(fc.integer({ min: 0, max: 10_000 }), fc.constantFrom(0, 1, 9_999, 10_000, 10_001)),
    }),
    weight: 2,
  },
  { arbitrary: callArb("refund", { warp: fc.boolean() }), weight: 3 },
  { arbitrary: callArb("withdraw"), weight: 3 },
);

const WANT = { deliver: M.Pending, release: M.Delivered, revise: M.Delivered };

function concretize(m, raw) {
  const a = { ...raw };
  const n = m.ms.length;
  if (a.adversarial) {
    if (a.kind in WANT) a.i = a.pick % (n + 1); // n is out of range
    return a;
  }
  if (a.kind in WANT) {
    const eligible = m.ms.map((x, i) => (x.st === WANT[a.kind] ? i : -1)).filter((i) => i >= 0);
    a.i = eligible.length ? eligible[a.pick % eligible.length] : a.pick % n;
  }
  if (a.kind === "dispute") a.who = a.pick % 2 ? "client" : "freelancer";
  else if (a.kind === "withdraw") {
    const owed = Object.keys(m.pending).filter((r) => m.pending[r] > 0n);
    if (owed.length) a.who = owed[a.pick % owed.length];
  } else a.who = RIGHT[a.kind];
  return a;
}

const scenarioArb = fc.record({
  feeBps: fc.oneof(fc.integer({ min: 0, max: 1_000 }), fc.constantFrom(0, 1, 999, 1_000)),
  amounts: fc.array(fc.bigInt({ min: 1n, max: 5n * 10n ** 18n }), { minLength: 1, maxLength: 4 }),
  actions: fc.array(actionArb, { minLength: 6, maxLength: 24, size: "max" }),
});

// Reference model ---------------------------------------------------------

function newModel(amounts, feeBps) {
  const total = amounts.reduce((a, b) => a + b, 0n);
  return {
    status: S.Funded,
    feeBps: BigInt(feeBps),
    total,
    ms: amounts.map((amount) => ({ amount, st: M.Pending })),
    released: 0n,
    pending: { client: 0n, freelancer: 0n, arbiter: 0n, outsider: 0n, fee: 0n },
    balance: total,
    pastDeadline: false,
  };
}

const working = (m) => m.status === S.Funded || m.status === S.Delivered;

function sync(m) {
  if (!working(m)) return;
  if (m.ms.every((x) => x.st === M.Released)) m.status = S.Released;
  else if (m.ms.some((x) => x.st === M.Delivered)) m.status = S.Delivered;
  else m.status = S.Funded;
}

// Applies an action to the model. Returns false when the contract must revert.
function step(m, a) {
  const ms = m.ms[a.i];
  switch (a.kind) {
    case "deliver":
      if (a.who !== "freelancer" || !working(m) || !ms || ms.st !== M.Pending) return false;
      ms.st = M.Delivered;
      sync(m);
      return true;
    case "revise":
      if (a.who !== "client" || !working(m) || !ms || ms.st !== M.Delivered) return false;
      ms.st = M.Pending;
      sync(m);
      return true;
    case "release": {
      if (a.who !== "client" || !working(m) || !ms || ms.st !== M.Delivered) return false;
      const fee = (ms.amount * m.feeBps) / 10_000n;
      ms.st = M.Released;
      m.released += ms.amount;
      m.pending.freelancer += ms.amount - fee;
      m.pending.fee += fee;
      sync(m);
      return true;
    }
    case "dispute":
      if (!working(m) || (a.who !== "client" && a.who !== "freelancer")) return false;
      m.status = S.Disputed;
      return true;
    case "resolve": {
      if (a.who !== "arbiter" || m.status !== S.Disputed || a.share > 10_000) return false;
      const remaining = m.total - m.released;
      const gross = (remaining * BigInt(a.share)) / 10_000n;
      const fee = (gross * m.feeBps) / 10_000n;
      m.pending.freelancer += gross - fee;
      m.pending.fee += fee;
      m.pending.client += remaining - gross;
      m.status = S.Resolved;
      return true;
    }
    case "refund":
      if (a.warp) m.pastDeadline = true;
      if (a.who !== "client" || m.status !== S.Funded || !m.pastDeadline) return false;
      m.pending.client += m.total - m.released;
      m.status = S.Refunded;
      return true;
    case "withdraw": {
      const amount = m.pending[a.who];
      if (amount === 0n) return false;
      m.pending[a.who] = 0n;
      m.balance -= amount;
      return true;
    }
    default:
      throw new Error(`unknown action ${a.kind}`);
  }
}

// Contract driver -----------------------------------------------------------

async function send(escrow, signer, a) {
  const c = escrow.connect(signer);
  switch (a.kind) {
    case "deliver":
      return c.submitMilestoneDelivery(a.i, `Qm${a.i}`);
    case "revise":
      return c.requestMilestoneRevision(a.i, "changes");
    case "release":
      return c.releaseMilestone(a.i);
    case "dispute":
      return c.raiseDispute("disagree");
    case "resolve":
      return c.resolveDispute(a.share);
    case "refund":
      return c.refundAfterDeadline();
    case "withdraw":
      return c.withdraw();
    default:
      throw new Error(`unknown action ${a.kind}`);
  }
}

describe("Stateful model (property-based, fast-check)", function () {
  this.timeout(600_000);

  let signers;
  let base;
  const stats = { runs: 0, ok: 0, reverted: 0 };

  before(async function () {
    const [, client, freelancer, arbiter, outsider, feeRecipient] = await ethers.getSigners();
    signers = { client, freelancer, arbiter, outsider, fee: feeRecipient };
    base = await takeSnapshot();
  });

  after(async function () {
    await base.restore();
  });

  it("contract matches the reference model for random call sequences", async function () {
    await fc.assert(
      fc.asyncProperty(scenarioArb, async ({ feeBps, amounts, actions }) => {
        const snap = await takeSnapshot();
        try {
          const Factory = await ethers.getContractFactory("EscrowFactory");
          const factory = await Factory.deploy(signers.arbiter.address, signers.fee.address, feeBps);
          const deadline = (await time.latest()) + WEEK;
          const receipt = await (
            await factory
              .connect(signers.client)
              .createEscrowWithMilestones(signers.freelancer.address, amounts, deadline)
          ).wait();
          const created = receipt.logs
            .map((l) => factory.interface.parseLog(l))
            .find((p) => p && p.name === "EscrowCreated");
          const escrow = await ethers.getContractAt("FreelanceEscrow", created.args.escrow);
          const model = newModel(amounts, feeBps);
          await escrow.connect(signers.client).fund({ value: model.total });
          const addr = await escrow.getAddress();
          stats.runs += 1;

          for (const raw of actions) {
            const a = concretize(model, raw);
            if (a.kind === "refund" && a.warp && !model.pastDeadline) await time.increaseTo(deadline + 1);
            const expectOk = step(model, a);
            let ok = true;
            try {
              await (await send(escrow, signers[a.who], a)).wait();
            } catch (err) {
              ok = false;
            }
            const label = `${a.kind} by ${a.who} ${JSON.stringify(a, (_, v) => (typeof v === "bigint" ? `${v}` : v))}`;
            expect(ok, `success mismatch: ${label}`).to.equal(expectOk);
            ok ? stats.ok++ : stats.reverted++;
            const k = `${a.kind}:${ok ? 'ok' : 'rev'}`;
            stats.byKind = stats.byKind || {};
            stats.byKind[k] = (stats.byKind[k] || 0) + 1;

            const roles = ["client", "freelancer", "arbiter", "outsider", "fee"];
            const [status, released, balance, onChainMs, pendings] = await Promise.all([
              escrow.status(),
              escrow.releasedTotal(),
              ethers.provider.getBalance(addr),
              Promise.all(model.ms.map((_, i) => escrow.milestones(i))),
              Promise.all(roles.map((r) => escrow.pendingWithdrawals(signers[r].address))),
            ]);
            expect(Number(status), `status after ${label}`).to.equal(model.status);
            expect(released, `releasedTotal after ${label}`).to.equal(model.released);
            onChainMs.forEach((m, i) =>
              expect(Number(m.status), `milestone ${i} after ${label}`).to.equal(model.ms[i].st),
            );
            roles.forEach((r, i) => expect(pendings[i], `pending[${r}] after ${label}`).to.equal(model.pending[r]));
            expect(balance, `balance after ${label}`).to.equal(model.balance);

            // Conservation: ETH still held == credits owed + funds still locked.
            const owed = Object.values(model.pending).reduce((x, y) => x + y, 0n);
            const locked = working(model) || model.status === S.Disputed ? model.total - model.released : 0n;
            expect(model.balance).to.equal(owed + locked);
          }
        } finally {
          await snap.restore();
        }
      }),
      { numRuns: NUM_RUNS, seed: SEED, endOnFailure: false },
    );

    // Anti-vacuity: the generator must reach real state changes, not just reverts.
    expect(stats.runs).to.be.at.least(NUM_RUNS);
    expect(stats.ok, `successful calls (${JSON.stringify(stats)})`).to.be.above(NUM_RUNS);
    for (const kind of ["deliver", "release", "revise", "dispute", "resolve", "refund", "withdraw"]) {
      expect(stats.byKind[`${kind}:ok`] || 0, `${kind} never succeeded: ${JSON.stringify(stats)}`).to.be.above(0);
    }
    console.log(`      fast-check: ${JSON.stringify(stats)}`);
    expect(stats.reverted).to.be.above(0);
  });
});
