# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **Torchling (炬灵)**, please report it privately rather than opening a public GitHub issue.

- **Preferred channel**: Open a private report through [GitHub Security Advisories](https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-/security/advisories).
- **Official website**: [https://www.torchling.com](https://www.torchling.com)

Please include:

1. A clear description of the issue and affected component or route.
2. Minimal steps to reproduce or a proof of concept.
3. Estimated impact and any suggested mitigation.

Do not include production credentials, private keys, personal user data, or unrelated third-party secrets in your report.

## Security Architecture & Deployment Boundaries

Torchling is designed for self-hosted, isolated operation:

- **Workspace & Data Isolation**: Four workspace tiers enforced by role-based access control (RBAC) and PostgreSQL `FORCE RLS`.
- **Execution Isolation**: Container-isolated managed cloud computers with idle hibernation, separate from local workstation execution via the Torchling CLI.
- **Credential Vault**: Secrets stored encrypted with blind filling, TOTP support, and mandatory human takeover for sensitive authentication steps.
- **Isolated Document Origin**: Stock ONLYOFFICE Docs Community Edition runs on an isolated origin separate from main workspace cookies.
- **Local Embeddings & Voice**: Local `bge-small-zh-v1.5` embeddings and local STT/TTS keep internal knowledge and audio on-premise by default.

For full hardening guidance, see [Self-Hosting & Security Architecture](./docs/public/self-hosting-security.md) and [Open-Source Attribution & Privacy](./docs/public/attribution-and-privacy.md).
