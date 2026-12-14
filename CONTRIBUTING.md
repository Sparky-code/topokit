# Contributing to topokit

Thanks for helping. topokit is small on purpose: plain functions, no runtime
dependencies, and every map service reached through an address you can change.

## Before you start

- **Bugs:** open an issue with what you did, what you expected and what
  happened. A short example (points, a server answer) helps most.
- **New features:** open an issue first, so we can agree it belongs in
  topokit rather than in an app built on it.
- **Security problems:** please don't open a public issue. Email
  sparky-studio@proton.me instead.

## Making a change

1. Fork the repo and branch from `main`.
2. `npm install`, then make your change with tests next to the existing ones
   in `test/`.
3. Check everything passes:

   ```sh
   npm run typecheck
   npm test
   npm run build
   ```

4. Add a line to `CHANGELOG.md` under "Unreleased".
5. Open a pull request saying what changed and why.

Keep to the existing style: small modules, `[lat, lon]` positions, no
network calls in tests (use the fake fetch in `test/service.ts`), and each
provider's terms recorded in `src/providers.ts`.

## Licence of contributions

topokit is licensed under the [Apache License 2.0](LICENSE). By opening a
pull request, you agree that your contribution is licensed under the same
terms (section 5 of the licence), and that you have the right to submit it.
