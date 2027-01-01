# Security Policy

## Security Boundaries & Trust Model

**Important:** LumenKit's plugin error boundaries provide **failure isolation**, **not sandboxing**.

- Plugins execute inside the same Node.js process with the full privileges of the host bot (filesystem, network, environment variables, and Discord client token).
- Never install or run untrusted third-party plugins without auditing their source code and dependencies first.
- Error boundaries catch uncaught runtime exceptions so a single buggy plugin does not crash unrelated plugins or the host process—they do **not** defend against malicious code.

## Handling Secrets & Configuration

- **Never store secrets** (Discord bot tokens, database passwords, API keys, webhook URLs) in `JsonFileConfigStore` or other unencrypted JSON guild config files.
- Provide secrets via environment variables or a dedicated secret manager, and keep file-based stores in a directory with restricted filesystem permissions (`0700` / `0600`).
- Avoid logging raw `ctx.config` objects if they contain sensitive fields.

## Concurrency & Storage Guarantees

- `JsonFileConfigStore` uses atomic temp-file writes and a serialized in-process write queue, making it suitable for **single-process** bots.
- For **multi-process or sharded** deployments, implement `ConfigStore` (and `CooldownStore` / `RateLimitStore`) backed by Redis, PostgreSQL, or another database with transactional guarantees.

## Supported Versions

LumenKit is currently in `0.x` pre-1.0 development. Security fixes are applied to the latest `0.x` release on `main`.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately via GitHub Security Advisories:
https://github.com/watispro1/LumenKit/security/advisories/new

Include:
- A clear description of the vulnerability and its impact.
- Minimal reproduction steps or a proof-of-concept test case.
- Affected `@watispro1/lumenkit` and `discord.js` versions.
