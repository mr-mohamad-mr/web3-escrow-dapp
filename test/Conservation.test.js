const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, takeSnapshot } = require("@nomicfoundation/hardhat-network-helpers");

const SEVEN_DAYS = 7 * 24 * 60 * 60;

// Value-conservation invariant: whatever mix of milestone releases and
// dispute splits happens, the credits handed out (freelancer + fee recipient
// + client) must add up to exactly the wei locked in the contract, even for
// amounts that do not divide evenly by the basis-point maths.
describe("Value conservation", function () {
  // The deadline-refund case moves chain time forward; restore it so other
  // suites that compare against the wall clock are unaffected.
  let snapshot;
  before(async function () {
    snapshot = await takeSnapshot();
  });
  after(async function () {
    await snapshot.restore();
  });

  async function deploy(feeBps) {
    const [owner, client, freelancer, arbiter, feeRecipient] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("EscrowFactory");
    const factory = await Factory.deploy(arbiter.address, feeRecipient.address, feeBps);
    return { factory, client, freelancer, arbiter, feeRecipient };
  }

  async function createFunded(f, amounts) {
    const deadline = (await time.latest()) + SEVEN_DAYS;
    const tx = await f.factory
      .connect(f.client)
      .createEscrowWithMilestones(f.freelancer.address, amounts, deadline);
    const receipt = await tx.wait();
    const parsed = receipt.logs
      .map((l) => f.factory.interface.parseLog(l))
      .find((p) => p && p.name === "EscrowCreated");
    const escrow = await ethers.getContractAt("FreelanceEscrow", parsed.args.escrow);
    const total = amounts.reduce((a, b) => a + b, 0n);
    await escrow.connect(f.client).fund({ value: total });
    return { escrow, total };
  }

  async function credited(f, escrow) {
    const addrs = [f.freelancer, f.client, f.feeRecipient].map((s) => s.address);
    let sum = 0n;
    for (const a of addrs) sum += await escrow.pendingWithdrawals(a);
    return sum;
  }

  const FEES = [0, 1, 250, 999];
  const SHARES = [0, 1, 3333, 5000, 9999, 10_000];
  // Odd wei amounts: nothing divides evenly by 10_000.
  const AMOUNTS = [[7n], [1n, 2n, 3n], [333_333_333_333_333_333n, 1_000_000_000_000_000_007n]];

  for (const feeBps of FEES) {
    it(`dispute split credits exactly the locked balance at fee ${feeBps} bps`, async function () {
      const f = await deploy(feeBps);
      for (const amounts of AMOUNTS) {
        for (const share of SHARES) {
          const { escrow, total } = await createFunded(f, amounts);
          await escrow.connect(f.freelancer).raiseDispute("split test");
          await escrow.connect(f.arbiter).resolveDispute(share);
          expect(await credited(f, escrow), `amounts=${amounts} share=${share}`).to.equal(total);
          expect(await ethers.provider.getBalance(await escrow.getAddress())).to.equal(total);
        }
      }
    });
  }

  it("keeps the books balanced when a milestone is released before a dispute", async function () {
    const f = await deploy(250);
    for (const share of SHARES) {
      const { escrow, total } = await createFunded(f, [1_000_000_000_000_000_001n, 2_999_999_999_999_999_999n]);
      await escrow.connect(f.freelancer).submitMilestoneDelivery(0, "QmA");
      await escrow.connect(f.client).releaseMilestone(0);
      await escrow.connect(f.client).raiseDispute("rest of the job");
      await escrow.connect(f.arbiter).resolveDispute(share);
      expect(await credited(f, escrow), `share=${share}`).to.equal(total);
    }
  });

  it("keeps the books balanced when a milestone is released before a deadline refund", async function () {
    const f = await deploy(250);
    const { escrow, total } = await createFunded(f, [5n, 11n, 13n]);
    await escrow.connect(f.freelancer).submitMilestoneDelivery(1, "QmB");
    await escrow.connect(f.client).releaseMilestone(1);
    await time.increase(SEVEN_DAYS + 1);
    await escrow.connect(f.client).refundAfterDeadline();
    expect(await credited(f, escrow)).to.equal(total);
  });
});
