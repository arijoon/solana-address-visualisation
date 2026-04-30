export type EntityKind = "address" | "mint" | "token-account";

export interface AddressEntity {
  kind: "address";
  id: string;
  label: string;
  pubkey: string;
  color: number;
}

const WALLET_NAMES = [
  "Alice",
  "Bob",
  "Carol",
  "Dave",
  "Eve",
  "Frank",
  "Grace",
  "Heidi",
  "Ivan",
  "Judy",
];

const WALLET_COLORS = [
  0x9945ff, // Alice  - Solana purple
  0x00d4ff, // Bob    - cyan
  0xff7ac6, // Carol  - pink
  0xfbbf24, // Dave   - amber
  0x84cc16, // Eve    - lime
  0xfb923c, // Frank  - orange
  0x60a5fa, // Grace  - blue
  0xa78bfa, // Heidi  - lavender
  0xf472b6, // Ivan   - rose
  0x34d399, // Judy   - emerald
];

export interface MintEntity {
  kind: "mint";
  id: string;
  label: string;
  pubkey: string;
}

export type TokenAccountSource =
  | { type: "ata" }
  | { type: "seed"; base: string };

export interface TokenAccountEntity {
  kind: "token-account";
  id: string;
  pubkey: string;
  ownerId: string;
  mintId: string;
  source: TokenAccountSource;
  pending: boolean;
  balance: number;
}

export type Entity = AddressEntity | MintEntity | TokenAccountEntity;

function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

function hash16(input: string): string {
  const a = fnv1a("a:" + input).toString(16).padStart(8, "0");
  const b = fnv1a("b:" + input).toString(16).padStart(8, "0");
  return (a + b).toUpperCase();
}

export function deriveAtaPubkey(ownerPubkey: string, mintPubkey: string): string {
  return hash16(`ata|${ownerPubkey}|${mintPubkey}`);
}

export function deriveSeedPubkey(
  basePubkey: string,
  seed: string,
  programId = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
): string {
  return hash16(`seed|${basePubkey}|${seed}|${programId}`);
}

export function formatPubkey(pk: string): string {
  return `${pk.slice(0, 4)}…${pk.slice(-4)}`;
}

export type WorldEvent =
  | { type: "added"; entity: Entity }
  | {
      type: "ownerChanged";
      account: TokenAccountEntity;
      oldOwnerId: string;
      newOwnerId: string;
    }
  | { type: "materialized"; account: TokenAccountEntity }
  | { type: "balanceChanged"; account: TokenAccountEntity };

export type WorldListener = (ev: WorldEvent) => void;

export type Result<T> = { ok: true; value: T } | { ok: false; reason: string };

export class World {
  readonly entities = new Map<string, Entity>();
  private nextWalletNum = 1;
  private listeners = new Set<WorldListener>();

  on(listener: WorldListener): void {
    this.listeners.add(listener);
  }

  private emit(ev: WorldEvent): void {
    for (const l of this.listeners) l(ev);
  }

  createAddress(label?: string): AddressEntity {
    const num = this.nextWalletNum++;
    const id = `addr-${num}`;
    const pubkey = hash16(`address|${num}`);
    const finalLabel =
      label ?? WALLET_NAMES[num - 1] ?? `Wallet ${num}`;
    const color = WALLET_COLORS[(num - 1) % WALLET_COLORS.length];
    const ent: AddressEntity = {
      kind: "address",
      id,
      label: finalLabel,
      pubkey,
      color,
    };
    this.entities.set(id, ent);
    this.emit({ type: "added", entity: ent });
    return ent;
  }

  createMint(label: string): MintEntity {
    const id = `mint-${label}`;
    const existing = this.entities.get(id);
    if (existing && existing.kind === "mint") return existing;
    const pubkey = hash16(`mint|${label}`);
    const ent: MintEntity = { kind: "mint", id, label, pubkey };
    this.entities.set(id, ent);
    this.emit({ type: "added", entity: ent });
    return ent;
  }

  createATA(ownerId: string, mintId: string): Result<TokenAccountEntity> {
    const owner = this.entities.get(ownerId);
    const mint = this.entities.get(mintId);
    if (!owner || owner.kind !== "address")
      return { ok: false, reason: "owner not found" };
    if (!mint || mint.kind !== "mint")
      return { ok: false, reason: "mint not found" };
    const pubkey = deriveAtaPubkey(owner.pubkey, mint.pubkey);
    const id = `acc-${pubkey}`;
    if (this.entities.has(id)) {
      return {
        ok: false,
        reason: `ATA already exists for ${owner.label} + ${mint.label}`,
      };
    }
    const ent: TokenAccountEntity = {
      kind: "token-account",
      id,
      pubkey,
      ownerId,
      mintId,
      source: { type: "ata" },
      pending: false,
      balance: 0,
    };
    this.entities.set(id, ent);
    this.emit({ type: "added", entity: ent });
    return { ok: true, value: ent };
  }

  createSeedAccount(
    baseId: string,
    mintId: string,
    seed: string,
  ): Result<TokenAccountEntity> {
    if (!seed.trim()) return { ok: false, reason: "seed cannot be empty" };
    const base = this.entities.get(baseId);
    const mint = this.entities.get(mintId);
    if (!base || base.kind !== "address")
      return { ok: false, reason: "base address not found" };
    if (!mint || mint.kind !== "mint")
      return { ok: false, reason: "mint not found" };
    const pubkey = deriveSeedPubkey(base.pubkey, seed);
    const id = `acc-${pubkey}`;
    if (this.entities.has(id)) {
      return { ok: false, reason: `seed "${seed}" already used with this base` };
    }
    const ent: TokenAccountEntity = {
      kind: "token-account",
      id,
      pubkey,
      ownerId: baseId,
      mintId,
      source: { type: "seed", base: seed },
      pending: false,
      balance: 0,
    };
    this.entities.set(id, ent);
    this.emit({ type: "added", entity: ent });
    return { ok: true, value: ent };
  }

  private createPendingATA(
    ownerId: string,
    mintId: string,
  ): TokenAccountEntity | undefined {
    const owner = this.entities.get(ownerId);
    const mint = this.entities.get(mintId);
    if (!owner || owner.kind !== "address") return undefined;
    if (!mint || mint.kind !== "mint") return undefined;
    const pubkey = deriveAtaPubkey(owner.pubkey, mint.pubkey);
    const id = `acc-${pubkey}`;
    const existing = this.entities.get(id);
    if (existing && existing.kind === "token-account") return existing;
    const ent: TokenAccountEntity = {
      kind: "token-account",
      id,
      pubkey,
      ownerId,
      mintId,
      source: { type: "ata" },
      pending: true,
      balance: 0,
    };
    this.entities.set(id, ent);
    this.emit({ type: "added", entity: ent });
    return ent;
  }

  incrementBalance(accountId: string, by = 1): Result<TokenAccountEntity> {
    const acc = this.entities.get(accountId);
    if (!acc || acc.kind !== "token-account")
      return { ok: false, reason: "account not found" };
    if (acc.pending)
      return { ok: false, reason: "account is not yet created" };
    acc.balance += by;
    this.emit({ type: "balanceChanged", account: acc });
    return { ok: true, value: acc };
  }

  balanceOf(addressId: string): number {
    let total = 0;
    for (const e of this.entities.values()) {
      if (
        e.kind === "token-account" &&
        e.ownerId === addressId &&
        !e.pending
      ) {
        total += e.balance;
      }
    }
    return total;
  }

  materializeAccount(accountId: string): Result<TokenAccountEntity> {
    const acc = this.entities.get(accountId);
    if (!acc || acc.kind !== "token-account")
      return { ok: false, reason: "account not found" };
    if (!acc.pending)
      return { ok: false, reason: "account already created" };
    acc.pending = false;
    this.emit({ type: "materialized", account: acc });
    return { ok: true, value: acc };
  }

  transferAuthority(
    accountId: string,
  ): Result<{ account: TokenAccountEntity; newOwner: AddressEntity }> {
    const acc = this.entities.get(accountId);
    if (!acc || acc.kind !== "token-account")
      return { ok: false, reason: "account not found" };
    if (acc.source.type !== "seed") {
      return {
        ok: false,
        reason: "only seed-derived accounts support transfer in this demo",
      };
    }

    const usedOwners = new Set<string>();
    for (const e of this.entities.values()) {
      if (e.kind === "token-account" && e.mintId === acc.mintId && !e.pending) {
        usedOwners.add(e.ownerId);
      }
    }

    let candidate: AddressEntity | undefined;
    for (const e of this.entities.values()) {
      if (e.kind === "address" && !usedOwners.has(e.id)) {
        candidate = e;
        break;
      }
    }
    if (!candidate) {
      candidate = this.createAddress();
      const mints: MintEntity[] = [];
      for (const e of this.entities.values()) {
        if (e.kind === "mint") mints.push(e);
      }
      for (const m of mints) {
        this.createPendingATA(candidate.id, m.id);
      }
    }

    const oldOwnerId = acc.ownerId;
    if (oldOwnerId === candidate.id) {
      return { ok: false, reason: "no fresh wallet available" };
    }
    acc.ownerId = candidate.id;
    this.emit({
      type: "ownerChanged",
      account: acc,
      oldOwnerId,
      newOwnerId: candidate.id,
    });
    return { ok: true, value: { account: acc, newOwner: candidate } };
  }
}
