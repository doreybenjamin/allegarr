# Contributing

Thanks for your interest in Allegarr. Issues and pull requests are welcome.

## Before you start

- Read [the design document](docs/superpowers/specs/2026-11-06-allegarr-design.md): it is the reference for behaviour. If your change contradicts it, update it in the same pull request.
- For a bigger change, open an issue first so the direction can be agreed.
- For a security problem, do not open an issue: see [SECURITY.md](SECURITY.md).

## Setting up

See [docs/development.md](docs/development.md) for the local run, the tests and the live probe. You need Node.js 22.12 or newer and pnpm (via Corepack).

```bash
pnpm install
pnpm typecheck
pnpm test
```

## Rules for a change

- Write a failing test first for any new logic or bug fix.
- Keep changes small and limited to one purpose. No option or abstraction without a present need.
- Do not bypass a check: no `@ts-ignore`, no disabled test, no `--no-verify`.
- Never call a real Radarr or Sonarr instance from tests. Do not commit API keys, passwords, tokens or `.env` files. Clean any recorded response before saving it as a fixture.
- Code, comments, documentation and interface are in English.
- Commits follow [Conventional Commits](https://www.conventionalcommits.org/), for example `feat(scanner): resume after an interruption`.
- Run `pnpm typecheck`, `pnpm test` and `pnpm run audit` before opening the pull request, and say what you did not verify.

The safety rules of the project (no deletion before a download finishes, one title per click, authentication on every route, no secrets in logs) are in [AGENTS.md](AGENTS.md). They apply to human contributors as well as to AI assistants.

## License

By contributing, you agree that your contribution is licensed under the [Apache License 2.0](LICENSE), as the rest of the project.
