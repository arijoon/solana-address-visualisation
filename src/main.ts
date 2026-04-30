import * as THREE from "three";
import { SceneManager } from "./scene";
import { World } from "./sim";

const canvas = document.getElementById("stage") as HTMLCanvasElement;
const generateAtaBtn = document.getElementById("generateAta") as HTMLButtonElement;
const seedInput = document.getElementById("seedInput") as HTMLInputElement;
const createSeedBtn = document.getElementById("createSeed") as HTMLButtonElement;
const status = document.getElementById("status") as HTMLDivElement;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

const sceneMgr = new SceneManager(document.body);

const world = new World();
sceneMgr.bind(world);

const alice = world.createAddress();
const usdt = world.createMint("USDT");

function resize(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setSize(w, h, false);
  sceneMgr.resize(w, h);
}
resize();
window.addEventListener("resize", resize);

let last = performance.now();
function loop(now: number): void {
  const dt = (now - last) / 1000;
  last = now;
  sceneMgr.tick(dt);
  renderer.render(sceneMgr.three, sceneMgr.camera);
  sceneMgr.css.render(sceneMgr.three, sceneMgr.camera);
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

generateAtaBtn.addEventListener("click", () => {
  const r = world.createATA(alice.id, usdt.id);
  flash(r.ok ? `ATA created` : r.reason);
});

createSeedBtn.addEventListener("click", () => {
  const seed = seedInput.value.trim();
  const r = world.createSeedAccount(alice.id, usdt.id, seed);
  if (r.ok) {
    flash(`Seed account "${seed}" created`);
    seedInput.value = "";
  } else {
    flash(r.reason);
  }
});

seedInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") createSeedBtn.click();
});

document.body.addEventListener("click", (e) => {
  const t = e.target;
  if (!(t instanceof HTMLElement)) return;
  if (t.matches("button.transfer")) {
    const accId = t.dataset.acc;
    if (!accId) return;
    const r = world.transferAuthority(accId);
    flash(r.ok ? `Authority → ${r.value.newOwner.label}` : r.reason);
  } else if (t.matches("button.create-ata")) {
    const accId = t.dataset.acc;
    if (!accId) return;
    const r = world.materializeAccount(accId);
    flash(r.ok ? `ATA created` : r.reason);
  } else if (t.matches("button.plus")) {
    const accId = t.dataset.acc;
    if (!accId) return;
    world.incrementBalance(accId);
  }
});

let flashTimer: number | undefined;
function flash(msg: string): void {
  status.textContent = msg;
  status.classList.add("show");
  if (flashTimer !== undefined) window.clearTimeout(flashTimer);
  flashTimer = window.setTimeout(() => status.classList.remove("show"), 2200);
}
