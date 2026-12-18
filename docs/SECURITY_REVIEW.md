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
