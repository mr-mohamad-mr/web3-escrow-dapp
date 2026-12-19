# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-19

### Added

- Slither static analysis in CI, failing on any finding of low severity or above.
- Property-based stateful model test (fast-check) that checks random call
  sequences against an independent model after every call.
- Coverage job with an enforced floor (`npm run coverage`), and the coverage
  report as a CI artifact.
- Tests for branches coverage found untested (`EdgeCases.test.js`).
- Architecture diagram (`docs/diagrams/`) and a Mermaid state diagram in the README.
- `docs/SECURITY_REVIEW.md` (entry points, who can write what, security
  properties, manual review notes) and `docs/GAS.md` (measured gas per call).
- Confirmation before raising a dispute, resolving one, or cancelling.
- `npm run gas` for a gas report.

### Changed

- Compiler pinned to `pragma solidity 0.8.24`.
- `_syncStatus()` reads each milestone status once (about 450 to 600 gas
  saved per delivery, release and revision).
- Frontend: parallel RPC reads on connect and when loading the timeline;
  functional state updates in the create form.
- Frontend accessibility: transaction status announced to screen readers,
  labelled icon buttons, visible keyboard focus, reduced-motion support,
  validation of the arbiter's share.
- CI cancels superseded runs and has per-job timeouts.

### Fixed

- `withdraw()` no longer writes state after its external call (dead restore
  code that Slither flagged as `reentrancy-eth`).
- An empty or invalid share no longer reaches `resolveDispute`.

## [1.0.0] - 2026-11-23

### Added

- First public release: `FreelanceEscrow` and `EscrowFactory` with milestones,
  disputes, deadline refunds and pull payouts; Hardhat tests; ethers v6
  interaction layer and CLI; React frontend; Docker demo; CI.
