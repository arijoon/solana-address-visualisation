# video-python-solana

Interactive WebGL visualization of how Solana accounts, token accounts, and authority transfer work. Three.js + TypeScript + Vite, dev environment via Nix flake.

## Run

```sh
nix develop          # drops into a shell with node, pnpm, ts
pnpm install
pnpm dev             # http://127.0.0.1:5173
```

`pnpm install` writes to `node_modules/` (symlinks into pnpm's content-addressed store at `~/.local/share/pnpm/store/v3/`). `PNPM_HOME` is overridden to `$PWD/.pnpm` so any `pnpm add -g` stays project-local.

## What it shows

Three columns:

- **Left** — wallets / addresses. Each gets a unique color from a 10-name palette (Alice, Bob, Carol, …).
- **Middle** — token accounts. Body is neutral slate; the colored strip across the top is the **owner's** color.
- **Right** — mints (currently just USDT).

### Concepts visualized

- **ATA — Associated Token Account.** Address is `find_program_address([owner, TOKEN_PROGRAM, mint], ATA_PROGRAM)`. Deterministic, so every wallet has exactly one canonical ATA per mint. Trying to generate it twice for the same `(owner, mint)` is rejected.
- **createWithSeed account.** Address is `sha256(base_pubkey || seed || program_id)`. A wallet can own many of these per mint (one per seed string). Unlike ATAs, they support an authority transfer.
- **SetAuthority / transfer authority.** Reassigns the seed account's owner to a wallet that has not previously held this mint. The demo auto-spawns such a wallet (Bob, Carol, …) when none exists. The owner-side line endpoint slides to the new owner and the strip color animates to match.
- **Pending accounts.** When a wallet is auto-spawned via transfer, it appears with a *pending* placeholder ATA — body dimmed, strip gray, edges faded, `Create` button. Clicking `Create` materializes it (the on-chain analogue of actually invoking `create_associated_token_account`).
- **Balances.** `+` button on each materialized token account adds 1. The owner card shows the live sum of balances across all their non-pending accounts. Transferring authority moves the balance with the account — the old owner's total drops, the new owner's picks it up.

Note: pubkeys here are FNV-1a-derived hex strings, not real base58 — visually plausible, not on-chain valid. The math (deterministic ATA derivation, seed combination) is structurally faithful.

## File layout

```
flake.nix         pinned nixpkgs (matching ~/.dotfiles), node 22 + pnpm + ts
index.html        full-screen canvas + control panel + label/button styles
package.json      three, vite, typescript
vite.config.ts
tsconfig.json     strict, ES2022, bundler resolution
src/
  sim.ts          domain layer: World, entities, deterministic key derivation, events
  scene.ts        render layer: Three.js + CSS2DRenderer, tween system, layout
  main.ts         wiring: renderer loop, panel buttons, delegated label clicks
```

`sim.ts` has no dependency on Three.js — the world emits events (`added`, `ownerChanged`, `materialized`, `balanceChanged`) that `scene.ts` consumes.

## Adding a new operation

1. Add the state mutation + event variant to `World` in `sim.ts`.
2. Handle the event in `SceneManager.bind` in `scene.ts` (animate / refresh labels).
3. If it's user-triggered, add either a panel button in `index.html` + handler in `main.ts`, or a per-card button in `labelHtml` and a delegated handler.
