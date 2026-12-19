# Gas

Measured with `hardhat-gas-reporter` on the local Hardhat network
(Solidity 0.8.24, optimizer on, 200 runs) while running the test suite:

```bash
npm run gas        # REPORT_GAS=1 hardhat test
```

Averages depend on the mix of calls the tests make (one or several
milestones, with or without a fee), so treat them as typical values, not
exact quotes. Values below are from `FC_RUNS=5`.

| Contract | Method | Min | Max | Avg |
| --- | --- | ---: | ---: | ---: |
| EscrowFactory | createEscrow | 2,230,032 | 2,281,344 | 2,271,929 |
| EscrowFactory | createEscrowWithMilestones | 2,230,407 | 2,376,642 | 2,275,689 |
| EscrowFactory | setArbiter / setFeeBps / setFeeRecipient | | | 30,003 to 30,585 |
| FreelanceEscrow | fund | | | 69,921 |
| FreelanceEscrow | submitMilestoneDelivery | 71,016 | 149,988 | 136,393 |
| FreelanceEscrow | requestMilestoneRevision | 56,559 | 59,217 | 57,888 |
| FreelanceEscrow | releaseMilestone | 60,703 | 114,486 | 107,913 |
| FreelanceEscrow | raiseDispute | 52,025 | 52,423 | 52,091 |
| FreelanceEscrow | resolveDispute | 44,650 | 101,140 | 73,726 |
| FreelanceEscrow | refundAfterDeadline | | | 54,959 |
| FreelanceEscrow | cancel | | | 44,718 |
| FreelanceEscrow | withdraw | | | 32,476 |

## Change in v1.1.0

`_syncStatus()` runs after every delivery, revision and release. It used to
read each milestone's status from storage twice; it now reads it once.
Same tests, same seed, before and after:

| Method (avg) | Before | After | Saved |
| --- | ---: | ---: | ---: |
| submitMilestoneDelivery | 136,965 | 136,393 | 572 |
| releaseMilestone | 108,511 | 107,913 | 598 |
| requestMilestoneRevision | 58,337 | 57,888 | 449 |

## Known trade-offs (not changed)

- **Escrow creation costs about 2.27M gas** because the factory deploys a
  full `FreelanceEscrow` for every job. EIP-1167 minimal proxies (clones)
  would cut that to a few hundred thousand gas, but clones cannot use
  `immutable` variables, so the parties, amount, deadline and fee would
  move into storage behind an initializer. That adds an initialization
  attack surface and costs an extra storage read on most calls. For a demo
  that values a small, auditable surface, full deployment was kept.
- **The delivery hash is stored twice** (per milestone and as the latest
  `deliveryHash`). The duplicate keeps the public `deliveryHash()` and
  `getDetails()` API stable; dropping it would save one string write per
  delivery.
