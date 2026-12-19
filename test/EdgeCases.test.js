const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");

// Branches the other suites did not reach (found with `npx hardhat coverage`).

const SEVEN_DAYS = 7 * 24 * 60 * 60;

describe("Edge cases", function () {
  async function fixture() {
    const [owner, client, freelancer, arbiter, feeRecipient, newRecipient] = await ethers.getSigners();
    const Factory = await ethers.getContractFactory("EscrowFactory");
    const factory = await Factory.deploy(arbiter.address, feeRecipient.address, 250);
    return { factory, owner, client, freelancer, arbiter, feeRecipient, newRecipient };
  }

  async function createEscrow(f, amounts) {
    const deadline = (await time.latest()) + SEVEN_DAYS;
    const receipt = await (
      await f.factory.connect(f.client).createEscrowWithMilestones(f.freelancer.address, amounts, deadline)
    ).wait();
    const created = receipt.logs
      .map((l) => f.factory.interface.parseLog(l))
      .find((p) => p && p.name === "EscrowCreated");
    return ethers.getContractAt("FreelanceEscrow", created.args.escrow);
  }

  it("a new fee recipient applies to new escrows only", async function () {
    const f = await loadFixture(fixture);
    const before = await createEscrow(f, [ethers.parseEther("1")]);

    await expect(f.factory.setFeeRecipient(f.newRecipient.address))
      .to.emit(f.factory, "FeeRecipientUpdated")
      .withArgs(f.feeRecipient.address, f.newRecipient.address);
    expect(await f.factory.feeRecipient()).to.equal(f.newRecipient.address);

    const after = await createEscrow(f, [ethers.parseEther("1")]);
    expect(await before.feeRecipient()).to.equal(f.feeRecipient.address);
    expect(await after.feeRecipient()).to.equal(f.newRecipient.address);
  });

  it("a direct deployment with a zero party address reverts", async function () {
    const f = await loadFixture(fixture);
    const Escrow = await ethers.getContractFactory("FreelanceEscrow");
    const deadline = (await time.latest()) + SEVEN_DAYS;
    const one = ethers.parseEther("1");
    const args = (client, freelancer, arbiter) => [
      client, freelancer, arbiter, one, [one], deadline, 250, f.feeRecipient.address,
    ];
    const Z = ethers.ZeroAddress;
    await expect(Escrow.deploy(...args(Z, f.freelancer.address, f.arbiter.address)))
      .to.be.revertedWithCustomError(Escrow, "ZeroAddress");
    await expect(Escrow.deploy(...args(f.client.address, Z, f.arbiter.address)))
      .to.be.revertedWithCustomError(Escrow, "ZeroAddress");
    await expect(Escrow.deploy(...args(f.client.address, f.freelancer.address, Z)))
      .to.be.revertedWithCustomError(Escrow, "ZeroAddress");
  });

  it("single-milestone wrappers reject calls before funding", async function () {
    const f = await loadFixture(fixture);
    const escrow = await createEscrow(f, [ethers.parseEther("1")]);
    await expect(escrow.connect(f.freelancer).submitDelivery("QmEarly"))
      .to.be.revertedWithCustomError(escrow, "InvalidStatus")
      .withArgs(0, 1);
    await expect(escrow.connect(f.client).requestRevision("too early"))
      .to.be.revertedWithCustomError(escrow, "InvalidStatus")
      .withArgs(0, 1);
  });
});
