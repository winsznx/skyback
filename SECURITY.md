# Security

Skyback runs on Solana devnet with test money only. Nothing here has had a
security audit or a legal review, and real-money operation is disabled in code
(`ALLOW_REAL_MONEY=false`, devnet genesis check at startup).

## Reporting a vulnerability

Use GitHub's private vulnerability reporting for this repository:
https://github.com/winsznx/skyback/security/advisories/new

Please include the affected component (program, backend, web), steps to
reproduce, and any transaction signatures. We aim to acknowledge reports within
three days. A project mailbox has not been published yet; until it is, the
GitHub channel above is the only reporting channel.

## Trust boundaries worth knowing

- The Skyback program's upgrade key is held by its builder. An upgrade could
  change the rules.
- PREDICT's pm-AMM program has a single upgrade key and no third-party audit at
  its last release.
- The attestor is a trusted input. Anyone can recompute the weather rule from the
  public evidence file and compare the evidence hash.
- The order issuer key signs order intents only; it cannot move funds.
