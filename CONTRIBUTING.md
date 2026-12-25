# Contributing to Torchling (炬灵)

**Torchling — Open-Source Infrastructure for AI Organizations.**  
**Own Your AI Organization.**

Thank you for your interest in contributing to Torchling.

## Ways to Contribute

- **Bug reports and feature requests**: Open an issue in [GitHub Issues](https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-/issues) with clear reproduction steps or use cases.
- **Documentation improvements**: Public product documentation lives under [`docs/public/`](./docs/public/) alongside [`README.md`](./README.md) and [`README.zh-CN.md`](./README.zh-CN.md).
- **Code contributions**: Submit focused pull requests with tests and a concise summary of the change and verification steps.

## Local Development

Requirements: **Node.js 24+**, **pnpm 12**, **PostgreSQL 15+**, and **Docker** (for container sandboxes / managed cloud computers).

```bash
git clone https://github.com/wintonxia-ai/Torchling-powered-by-Rakazo-Apache-2.0-.git
cd Torchling-powered-by-Rakazo-Apache-2.0-
cp .env.example .env
pnpm install
pnpm dev
```

Before opening a pull request, run the relevant checks for your area:

```bash
pnpm lint
pnpm check
pnpm test
```

## Public Documentation & Security Hygiene

- Never commit secrets, API keys, private hostnames, internal IP addresses, or real user data.
- Keep live production capabilities clearly separated from planned Roadmap items.
- Do not modify or remove [`LICENSE`](./LICENSE) or [`NOTICE`](./NOTICE).

## License

By contributing to Torchling, you agree that your contributions will be licensed under the [Apache License 2.0](./LICENSE). For third-party component boundaries (including unmodified stock ONLYOFFICE Docs Community Edition under AGPLv3), see [Open-Source Attribution & Privacy](./docs/public/attribution-and-privacy.md).
