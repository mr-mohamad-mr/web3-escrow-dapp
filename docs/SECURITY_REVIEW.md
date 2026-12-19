# Security review notes

Internal review of `contracts/` for this demo. It is **not** a third-party
audit. The contracts run on a local Hardhat chain only and must not hold real
funds.

## Entry points (state-changing only)

Read-only (`view`/`pure`) functions are excluded. Mapped with the method of
Trail of Bits' `entry-point-analyzer` skill and cross-checked with
`slither --print entry-points`.

### EscrowFactory

| Function | Who can call | Effect |
| --- | --- | --- |
| `createEscrow(freelancer, amount, deadline)` | anyone (becomes the client) | deploys a one-milestone `FreelanceEscrow` |
| `createEscrowWithMilestones(freelancer, amounts[], deadline)` | anyone (becomes the client) | deploys a milestone escrow; rejects empty or zero milestones, self-escrow, past deadline |
| `setArbiter(address)` | owner | arbiter for **future** escrows only |
| `setFeeBps(uint256)` | owner | fee for **future** escrows; capped at 1000 bps (10%) |
| `setFeeRecipient(address)` | owner | fee recipient for **future** escrows |
| `transferOwnership` / `renounceOwnership` | owner | OpenZeppelin `Ownable` |

Factory admin changes never touch escrows that already exist: client,
freelancer, arbiter, fee and fee recipient are `immutable` in each escrow.

### FreelanceEscrow

| Function | Who can call | Allowed in | Moves value? |
| --- | --- | --- | --- |
| `fund()` | client | Created, before deadline | locks exactly `amount` |
| `submitMilestoneDelivery(i, hash)` / `submitDelivery(hash)` | freelancer | Funded, Delivered | no |
| `requestMilestoneRevision(i, reason)` / `requestRevision(reason)` | client | Funded, Delivered | no |
| `releaseMilestone(i)` / `release()` | client | Funded, Delivered (milestone Delivered) | credits freelancer + fee |
| `raiseDispute(reason)` | client or freelancer | Funded, Delivered | no |
| `resolveDispute(shareBps)` | arbiter | Disputed | splits the **unreleased** remainder |
| `cancel()` | client | Created | no (nothing funded) |
| `refundAfterDeadline()` | client | Funded, after deadline | credits the client with the remainder |
| `withdraw()` | anyone with a credit | any | sends ETH (pull payment) |

`withdraw()` is the only function that sends ETH. It zeroes the credit
before the call, is `nonReentrant`, and reverts as a whole if the transfer
fails, so nothing is written after the external call.

## Who can write what

From `slither --print vars-and-auth` (Trail of Bits secure workflow, step 3):

| Contract | State written | Written by |
| --- | --- | --- |
| EscrowFactory | `arbiter`, `feeBps`, `feeRecipient` | owner only (`onlyOwner`), each change emits an event |
| EscrowFactory | `allEscrows`, `escrowsByClient`, `escrowsByFreelancer` | `createEscrow*` (any caller, who becomes the client; self-escrow rejected) |
| FreelanceEscrow | `client`, `freelancer`, `arbiter`, `amount`, `deadline`, `feeBps`, `feeRecipient` | constructor only (`immutable`) |
| FreelanceEscrow | `status`, `milestones`, `releasedTotal` | the lifecycle functions in the table above, each behind its role and state checks |
| FreelanceEscrow | `pendingWithdrawals` | credited by release, resolve and refund; cleared only by `withdraw()` for `msg.sender` |

## Security properties

Each property is checked by the tests named next to it.

1. **Value conservation.** ETH held = credits owed + funds still locked,
   after every call (`StatefulModel.property.test.js`, `Conservation.test.js`).
2. **Paid milestones stay paid.** Disputes and refunds split only
   `amount - releasedTotal` (`Milestones.test.js`, stateful test).
3. **Terminal states are final.** Released, Refunded, Cancelled and
   Resolved accept no further lifecycle calls; only `withdraw()` works
   (stateful test).
4. **Role checks.** Every state-changing call by the wrong party reverts
   (`FreelanceEscrow.test.js`, stateful test with random callers).
5. **Fee cap.** The fee never exceeds 10% and is fixed per escrow at
   creation (`EscrowFactory.test.js`, `EdgeCases.test.js`).
6. **No re-entrancy into payouts.** A malicious payee cannot withdraw twice
   (`FreelanceEscrow.test.js` with `ReentrancyAttacker`).

## Manual review notes

Areas automated tools miss (secure workflow, step 5):

- **Transaction ordering.** Delivery is not blocked after the deadline. A
  freelancer who sees the client's `refundAfterDeadline()` in the mempool
  can deliver first; the refund then reverts because a milestone is under
  review. Funds are not stuck: the client can request a revision (back to
  Funded) and refund, or release. This is a deliberate choice to let late
  work still be accepted; a stricter variant would reject deliveries after
  the deadline.
- **Privacy.** Delivery hashes, dispute reasons and revision reasons are
  public on chain. Store only content hashes or CIDs, never the work itself
  or personal data.
- **Randomness, signatures, oracles, flash loans.** Not used.
- **Arbiter trust.** The arbiter decides disputes alone. That is the trust
  model of this design; a production version would use a multisig or an
  on-chain arbitration protocol.

## Guidelines check

From Trail of Bits' development guidelines:

- Compiler pinned to `pragma solidity 0.8.24` (was `^0.8.24`), so tests
  and any deployment use the same compiler.
- NatSpec on every external and public function.
- No upgradeability, proxy or `delegatecall` surface; dependencies are
  OpenZeppelin Contracts 5 from npm, not copied code.
- Coverage is enforced in CI: 100% lines, 100% functions, 89% branches.

## Static analysis (Slither)

CI runs Slither 0.11 on every push with `slither.config.json` and fails on any
finding of low severity or above. Current result: **0 findings**.

Fixed in this review:

- `reentrancy-eth` on `withdraw()`: the old code restored the balance after a
  failed transfer and then reverted. The revert already rolls the balance
  back, so the write was dead code that also put a state write after an
  external call. Removed.
- `cache-array-length` in `_syncStatus()`: loop bound cached.
- `uninitialized-local`: locals now initialised explicitly.

Excluded detectors, with the reason:

| Detector | Why it is excluded |
| --- | --- |
| `timestamp` | Deadlines are measured in days; a validator's few seconds of drift cannot change an outcome. |
| `low-level-calls` | `call{value:}` in `withdraw()` is the intended way to send ETH to contracts and EOAs. |
| `divide-before-multiply` | In `resolveDispute` the fee is charged on the freelancer's gross share by design. Rounding is at most 1 wei per step and is covered by the conservation tests. |
| `naming-convention` | Leading-underscore parameters are this codebase's style. |

`contracts/test/` (the re-entrancy attacker used by the tests) is filtered out.

## Property-based tests

`test/StatefulModel.property.test.js` drives random call sequences
(including wrong callers and wrong states) through the real contracts and a
separate reference model, checking after every call that both agree on
success/revert, statuses, credits and the ETH balance. Set `FC_RUNS` to run
more cases.

To check that the property test has teeth, a bug was injected by hand
(`refundAfterDeadline` refunding the full amount instead of the unreleased
remainder). The test failed and fast-check shrank it to a 3-call
counterexample: deliver milestone 0, release it, refund after the deadline.
The change was then reverted.
