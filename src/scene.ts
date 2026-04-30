import * as THREE from "three";
import {
  CSS2DObject,
  CSS2DRenderer,
} from "three/examples/jsm/renderers/CSS2DRenderer.js";
import {
  type Entity,
  type TokenAccountEntity,
  type World,
  formatPubkey,
} from "./sim";

type Column = "address" | "account" | "mint";

interface CardVisual {
  group: THREE.Group;
  mesh: THREE.Mesh;
  label: CSS2DObject;
  column: Column;
  strip?: THREE.Mesh;
  plusButton?: CSS2DObject;
}

interface EdgeVisual {
  line: THREE.Line;
  fromId: string;
  toId: string;
  progress: number;
  animating: boolean;
}

interface Tween {
  duration: number;
  elapsed: number;
  apply: (t: number) => void;
  onDone?: () => void;
}

const COLUMN_X: Record<Column, number> = {
  address: -8,
  account: 0,
  mint: 8,
};

const MINT_COLOR = 0xff9533;
const ACCOUNT_BODY_COLOR = 0x3f3f46;

const CARD_W = 4.5;
const CARD_H = 2.4;
const CARD_D = 0.2;
const SLOT_SPACING = 3.0;
const STRIP_H = 0.42;

export class SceneManager {
  readonly three = new THREE.Scene();
  readonly camera: THREE.OrthographicCamera;
  readonly css = new CSS2DRenderer();

  private cards = new Map<string, CardVisual>();
  private edges = new Map<string, EdgeVisual>();
  private slots: Record<Column, string[]> = { address: [], account: [], mint: [] };
  private tweens: Tween[] = [];
  private world: World | null = null;

  constructor(container: HTMLElement) {
    this.three.background = new THREE.Color(0x0b0d10);

    const aspect = window.innerWidth / window.innerHeight;
    const viewSize = 8;
    this.camera = new THREE.OrthographicCamera(
      -viewSize * aspect,
      viewSize * aspect,
      viewSize,
      -viewSize,
      0.1,
      100,
    );
    this.camera.position.set(0, 0, 10);

    this.three.add(new THREE.AmbientLight(0xffffff, 0.75));
    const key = new THREE.DirectionalLight(0xffffff, 0.55);
    key.position.set(2, 4, 6);
    this.three.add(key);

    this.css.setSize(window.innerWidth, window.innerHeight);
    const dom = this.css.domElement;
    dom.style.position = "absolute";
    dom.style.top = "0";
    dom.style.left = "0";
    dom.style.pointerEvents = "none";
    container.appendChild(dom);
  }

  bind(world: World): void {
    this.world = world;
    world.on((ev) => {
      if (ev.type === "added") {
        this.addCard(ev.entity);
        if (ev.entity.kind === "token-account") {
          const dim = ev.entity.pending;
          this.addEdge(ev.entity.ownerId, ev.entity.id, dim);
          this.addEdge(ev.entity.id, ev.entity.mintId, dim);
        }
      } else if (ev.type === "ownerChanged") {
        this.transferEdge(ev.oldOwnerId, ev.account.id, ev.newOwnerId);
        this.refreshLabel(ev.oldOwnerId);
        this.refreshLabel(ev.newOwnerId);
        this.refreshLabel(ev.account.id);
      } else if (ev.type === "materialized") {
        this.materializeCard(ev.account);
      } else if (ev.type === "balanceChanged") {
        this.refreshLabel(ev.account.id);
        this.refreshLabel(ev.account.ownerId);
      }
    });
  }

  private refreshLabel(entityId: string): void {
    if (!this.world) return;
    const entity = this.world.entities.get(entityId);
    const card = this.cards.get(entityId);
    if (!entity || !card) return;
    card.label.element.innerHTML = this.labelHtml(entity);
  }

  tick(dt: number): void {
    this.tweens = this.tweens.filter((tw) => {
      tw.elapsed += dt;
      const t = Math.min(1, tw.elapsed / tw.duration);
      tw.apply(t);
      if (t >= 1) {
        tw.onDone?.();
        return false;
      }
      return true;
    });
    for (const edge of this.edges.values()) {
      if (!edge.animating) this.drawEdgeFromState(edge);
    }
  }

  resize(w: number, h: number): void {
    const aspect = w / h;
    const viewSize = 8;
    this.camera.left = -viewSize * aspect;
    this.camera.right = viewSize * aspect;
    this.camera.top = viewSize;
    this.camera.bottom = -viewSize;
    this.camera.updateProjectionMatrix();
    this.css.setSize(w, h);
  }

  private columnFor(entity: Entity): Column {
    if (entity.kind === "address") return "address";
    if (entity.kind === "mint") return "mint";
    return "account";
  }

  private bodyColor(entity: Entity): number {
    if (entity.kind === "address") return entity.color;
    if (entity.kind === "mint") return MINT_COLOR;
    return ACCOUNT_BODY_COLOR;
  }

  private addCard(entity: Entity): void {
    if (this.cards.has(entity.id)) return;
    const column = this.columnFor(entity);
    this.slots[column].push(entity.id);

    const pending = entity.kind === "token-account" && entity.pending;

    const group = new THREE.Group();
    const geom = new THREE.BoxGeometry(CARD_W, CARD_H, CARD_D);
    const mat = new THREE.MeshStandardMaterial({
      color: this.bodyColor(entity),
      roughness: 0.45,
      metalness: 0.15,
      transparent: true,
      opacity: pending ? 0.35 : 1,
    });
    const mesh = new THREE.Mesh(geom, mat);
    group.add(mesh);

    let strip: THREE.Mesh | undefined;
    if (entity.kind === "token-account") {
      const owner = this.cards.get(entity.ownerId);
      const ownerColor = owner
        ? (owner.mesh.material as THREE.MeshStandardMaterial).color.getHex()
        : 0xffffff;
      const stripColor = pending ? 0x6b7280 : ownerColor;
      const stripOpacity = pending ? 0.5 : 1;
      strip = this.makeStrip(stripColor, stripOpacity);
      group.add(strip);
    }

    const div = document.createElement("div");
    div.className = `card-label card-${entity.kind}${pending ? " pending" : ""}`;
    div.innerHTML = this.labelHtml(entity);
    const label = new CSS2DObject(div);
    label.position.set(0, -STRIP_H / 2, CARD_D);
    group.add(label);

    const targetY = this.slotY(column, this.slots[column].length - 1);
    group.position.set(COLUMN_X[column], targetY, 0);
    group.scale.setScalar(0.001);
    this.three.add(group);

    const card: CardVisual = { group, mesh, label, column, strip };
    this.cards.set(entity.id, card);
    if (entity.kind === "token-account" && !entity.pending) {
      this.addPlusButton(card, entity.id);
    }
    this.relayoutColumn(column);

    this.tweens.push({
      duration: 0.45,
      elapsed: 0,
      apply: (t) => {
        group.scale.setScalar(backOut(t));
      },
    });
  }

  private addPlusButton(card: CardVisual, accountId: string): void {
    if (card.plusButton) return;
    const el = document.createElement("button");
    el.className = "plus";
    el.type = "button";
    el.dataset.acc = accountId;
    el.textContent = "+";
    const obj = new CSS2DObject(el);
    obj.position.set(
      CARD_W / 2 - 0.3,
      CARD_H / 2 - STRIP_H / 2,
      CARD_D / 2 + 0.02,
    );
    card.group.add(obj);
    card.plusButton = obj;
  }

  private makeStrip(colorHex: number, opacity = 1): THREE.Mesh {
    const geom = new THREE.PlaneGeometry(CARD_W, STRIP_H);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity,
    });
    const mesh = new THREE.Mesh(geom, mat);
    mesh.position.set(0, CARD_H / 2 - STRIP_H / 2, CARD_D / 2 + 0.01);
    return mesh;
  }

  private labelHtml(entity: Entity): string {
    if (entity.kind === "address") {
      const total = this.world ? this.world.balanceOf(entity.id) : 0;
      return `<div class="title">${escapeHtml(entity.label)}</div>
              <div class="pk">${formatPubkey(entity.pubkey)}</div>
              <div class="total">Total: ${total}</div>`;
    }
    if (entity.kind === "mint") {
      return `<div class="title">Mint · ${escapeHtml(entity.label)}</div>
              <div class="pk">${formatPubkey(entity.pubkey)}</div>`;
    }
    const e = entity as TokenAccountEntity;
    const sub =
      e.source.type === "ata"
        ? "ATA"
        : `seed: "${escapeHtml(e.source.base)}"`;
    let btn = "";
    if (e.pending) {
      btn = `<button class="create-ata" data-acc="${e.id}" type="button">Create</button>`;
    } else if (e.source.type === "seed") {
      btn = `<button class="transfer" data-acc="${e.id}" type="button">Transfer authority</button>`;
    }
    const balance = e.pending
      ? ""
      : `<div class="balance">Balance: ${e.balance}</div>`;
    return `<div class="title">Token Account</div>
            <div class="pk">${formatPubkey(e.pubkey)}</div>
            <div class="sub">${sub}</div>
            ${balance}
            ${btn}`;
  }

  private relayoutColumn(column: Column): void {
    const ids = this.slots[column];
    ids.forEach((id, i) => {
      const card = this.cards.get(id);
      if (!card) return;
      const fromY = card.group.position.y;
      const toY = this.slotY(column, i);
      if (Math.abs(fromY - toY) < 0.001) return;
      this.tweens.push({
        duration: 0.35,
        elapsed: 0,
        apply: (t) => {
          card.group.position.y = lerp(fromY, toY, easeOut(t));
        },
      });
    });
  }

  private slotY(column: Column, slot: number): number {
    const total = this.slots[column].length;
    const offset = ((total - 1) * SLOT_SPACING) / 2;
    return offset - slot * SLOT_SPACING;
  }

  private edgeKey(fromId: string, toId: string): string {
    return `${fromId}->${toId}`;
  }

  private addEdge(fromId: string, toId: string, dim = false): void {
    const key = this.edgeKey(fromId, toId);
    if (this.edges.has(key)) return;
    const mat = new THREE.LineBasicMaterial({
      color: 0x6b7280,
      transparent: true,
      opacity: dim ? 0.25 : 0.75,
    });
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]);
    const line = new THREE.Line(geo, mat);
    line.position.z = -0.05;
    this.three.add(line);

    const edge: EdgeVisual = {
      line,
      fromId,
      toId,
      progress: 0,
      animating: true,
    };
    this.edges.set(key, edge);

    this.tweens.push({
      duration: 0.55,
      elapsed: 0,
      apply: (t) => {
        edge.progress = easeOut(t);
        this.drawEdgeFromState(edge);
      },
      onDone: () => {
        edge.animating = false;
      },
    });
  }

  private drawEdgeFromState(edge: EdgeVisual): void {
    const fromCard = this.cards.get(edge.fromId);
    const toCard = this.cards.get(edge.toId);
    if (!fromCard || !toCard) return;
    const a = fromCard.group.position;
    const b = toCard.group.position;
    const end = a.clone().lerp(b, edge.progress);
    edge.line.geometry.setFromPoints([a, end]);
  }

  private materializeCard(account: TokenAccountEntity): void {
    const card = this.cards.get(account.id);
    if (!card) return;

    const bodyMat = card.mesh.material as THREE.MeshStandardMaterial;
    const bodyFromOpacity = bodyMat.opacity;
    this.tweens.push({
      duration: 0.5,
      elapsed: 0,
      apply: (t) => {
        bodyMat.opacity = lerp(bodyFromOpacity, 1, easeOut(t));
      },
    });

    if (card.strip) {
      const stripMat = card.strip.material as THREE.MeshBasicMaterial;
      const fromColor = stripMat.color.clone();
      const fromOpacity = stripMat.opacity;
      const ownerCard = this.cards.get(account.ownerId);
      const targetColor = ownerCard
        ? (ownerCard.mesh.material as THREE.MeshStandardMaterial).color.clone()
        : new THREE.Color(0xffffff);
      this.tweens.push({
        duration: 0.5,
        elapsed: 0,
        apply: (t) => {
          const eased = easeOut(t);
          stripMat.color.copy(fromColor).lerp(targetColor, eased);
          stripMat.opacity = lerp(fromOpacity, 1, eased);
        },
      });
    }

    for (const edge of this.edges.values()) {
      if (edge.fromId === account.id || edge.toId === account.id) {
        const lineMat = edge.line.material as THREE.LineBasicMaterial;
        const fromOp = lineMat.opacity;
        this.tweens.push({
          duration: 0.5,
          elapsed: 0,
          apply: (t) => {
            lineMat.opacity = lerp(fromOp, 0.75, easeOut(t));
          },
        });
      }
    }

    card.label.element.classList.remove("pending");
    card.label.element.innerHTML = this.labelHtml(account);
    this.addPlusButton(card, account.id);
  }

  private transferEdge(
    oldOwnerId: string,
    accountId: string,
    newOwnerId: string,
  ): void {
    const oldKey = this.edgeKey(oldOwnerId, accountId);
    const edge = this.edges.get(oldKey);
    if (!edge) return;
    const oldOwnerCard = this.cards.get(oldOwnerId);
    const newOwnerCard = this.cards.get(newOwnerId);
    const accCard = this.cards.get(accountId);
    if (!oldOwnerCard || !newOwnerCard || !accCard) return;

    this.edges.delete(oldKey);
    edge.fromId = newOwnerId;
    this.edges.set(this.edgeKey(newOwnerId, accountId), edge);
    edge.animating = true;

    const startFrom = oldOwnerCard.group.position.clone();

    edge.line.material = new THREE.LineBasicMaterial({
      color: 0xffd166,
      transparent: true,
      opacity: 0.9,
    });

    this.tweens.push({
      duration: 0.8,
      elapsed: 0,
      apply: (t) => {
        const eased = easeInOut(t);
        const fromPos = startFrom.clone().lerp(newOwnerCard.group.position, eased);
        edge.line.geometry.setFromPoints([fromPos, accCard.group.position]);
      },
      onDone: () => {
        edge.animating = false;
        edge.line.material = new THREE.LineBasicMaterial({
          color: 0x6b7280,
          transparent: true,
          opacity: 0.75,
        });
      },
    });

    if (accCard.strip) {
      const strip = accCard.strip;
      const stripMat = strip.material as THREE.MeshBasicMaterial;
      const fromColor = stripMat.color.clone();
      const newOwnerColor = (
        newOwnerCard.mesh.material as THREE.MeshStandardMaterial
      ).color.clone();
      this.tweens.push({
        duration: 0.8,
        elapsed: 0,
        apply: (t) => {
          stripMat.color.copy(fromColor).lerp(newOwnerColor, easeInOut(t));
        },
      });
    }
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function backOut(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
