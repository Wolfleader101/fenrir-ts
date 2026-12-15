import "../style.css";
import { ConsoleLogger, Schedule, createGame, exposeInspector, type SystemCtx } from "fenrir-ts";
import { pixi2d } from "fenrir-ts/2d";
import { ControlActivated, control, modalScope, paginate, panel, scrollView, ui, type ScrollInfo } from "fenrir-ts/ui";
import { Container, Graphics, Text } from "pixi.js";
import { initDemoInfo, initDemoNav } from "../shared/demoNav.ts";

initDemoNav("ui-controls.html");
initDemoInfo("UI Controls", [
  "Tap a button, or Tab to it and press Enter",
  "Tab past the last button leaves the canvas",
  "Open the list: a modal sheet, closed with Escape",
  "The sheet is cleared and redrawn on every change; focus stays",
  "Open rewards: drag the list, flick it, wheel it, or Tab through the rows",
  "A tap claims a row; a drag does not. The bar over its foot does not scroll it",
]);

const logger = new ConsoleLogger();
const canvas = document.getElementById("canvas") as HTMLCanvasElement;
const pixi = pixi2d({ design: { width: 390, minHeight: 520 }, background: 0x0f2230, layers: ["hud", "sheet"] });
const game = await createGame({ canvas, logger, plugins: [pixi, ui({ pixi, summary: "UI controls demo" })] });
exposeInspector(game); // window.__FENRIR__.inspect().resources["fenrir.UiControls"] lists the controls

const ITEMS = Array.from({ length: 11 }, (_, i) => `Item ${i + 1}`);
const view = { count: 0, open: false, page: 0, picked: "nothing", dirty: true, rewards: false, claimed: new Set<number>() };

const ROW = 56;
const WINDOW = { x: 40, y: 100, width: 296, height: 5 * ROW };
const thumb = new Graphics();
// The game draws the thumb; the kit says where the list is, at first and each time it moves.
function drawThumb(_ctx: SystemCtx, { offset, max }: ScrollInfo): void {
  const length = (WINDOW.height * WINDOW.height) / (WINDOW.height + max);
  const y = WINDOW.y + (max ? (offset / max) * (WINDOW.height - length) : 0);
  thumb.clear().roundRect(WINDOW.x + WINDOW.width + 8, y, 6, length, 3).fill(0x9fd3ee);
}

function button(label: string, width = 160, height = 44): Container {
  const node = new Container();
  node.addChild(new Graphics().roundRect(0, 0, width, height, 10).fill(0x2b5d7a));
  const text = node.addChild(new Text({ text: label, style: { fill: 0xffffff, fontSize: 18 } }));
  text.position.set(12, (height - text.height) / 2);
  return node;
}

const hud = new Container();
const sheet = new Container();
const rewards = new Container();

function redrawRewards(): void {
  for (const child of rewards.removeChildren()) if (child !== thumb) child.destroy({ children: true });
  rewards.visible = view.rewards;
  if (!view.rewards) return;
  const close = (): void => {
    view.rewards = false;
    view.dirty = true;
  };
  modalScope(rewards, { label: "Rewards", onClose: close });
  rewards.addChild(new Graphics().rect(0, 0, 390, 520).fill({ color: 0x000000, alpha: 0.6 }));
  rewards.addChild(new Graphics().roundRect(20, 40, 350, 440, 16).fill(0x18394d));
  const title = rewards.addChild(new Text({ text: `Rewards: ${view.claimed.size} of 30 claimed`, style: { fill: 0xffffff, fontSize: 18 } }));
  title.position.set(40, 60);

  // Thirty rows in a window five rows tall. Rebuilt on every claim: the offset is kept under the id.
  const list = rewards.addChild(new Container({ x: WINDOW.x }));
  for (let i = 0; i < 30; i++) {
    const claimed = view.claimed.has(i);
    const row = list.addChild(button(claimed ? `Reward ${i + 1}: claimed` : `Reward ${i + 1}: tap to claim`, WINDOW.width, ROW - 8));
    row.y = i * ROW;
    row.alpha = claimed ? 0.5 : 1;
    control(row, { id: `reward-${i}`, label: `Reward ${i + 1} of 30${claimed ? ", claimed" : ""}`, disabled: claimed, onActivate: () => void (view.claimed.add(i), (view.dirty = true)) });
  }
  scrollView(list, { id: "rewards", label: "Rewards, 30 rows", window: WINDOW, start: 8 * ROW, onScroll: drawThumb });

  // Pinned over the list's foot: a drag that starts on it does not scroll the list under it.
  const bar = panel(rewards.addChild(new Container()));
  bar.position.set(WINDOW.x, WINDOW.y + WINDOW.height - 52);
  bar.addChild(new Graphics().roundRect(0, 0, WINDOW.width, 52, 8).fill({ color: 0x0b1a24, alpha: 0.92 }));
  const shut = bar.addChild(button("Close", 120, 36));
  shut.position.set(WINDOW.width - 128, 8);
  control(shut, { id: "close-rewards", label: "Close the rewards", onActivate: close });
  rewards.addChild(thumb);
}

function redraw(): void {
  for (const child of hud.removeChildren()) child.destroy({ children: true });
  for (const child of sheet.removeChildren()) child.destroy({ children: true });
  redrawRewards();
  const track = hud.addChild(button("Open rewards"));
  track.position.set(24, 200);
  control(track, { id: "open-rewards", label: "Open the rewards", onActivate: () => ((view.rewards = true), (view.dirty = true)) });

  const status = hud.addChild(new Text({ text: `Count ${view.count}, picked ${view.picked}`, style: { fill: 0xffffff, fontSize: 18 } }));
  status.position.set(24, 24);
  const plus = hud.addChild(button("Add one"));
  plus.position.set(24, 80);
  control(plus, { id: "add", label: `Add one, count ${view.count}`, onActivate: () => ((view.count += 1), (view.dirty = true)) });
  const open = hud.addChild(button("Open list"));
  open.position.set(24, 140);
  control(open, { id: "open", label: "Open the list", onActivate: () => ((view.open = true), (view.dirty = true)) });
  const reset = hud.addChild(button("Reset", 100));
  reset.position.set(200, 80);
  control(reset, { id: "reset", label: "Reset the count", disabled: view.count === 0, onActivate: () => ((view.count = 0), (view.dirty = true)) });
  reset.alpha = view.count === 0 ? 0.4 : 1;

  sheet.visible = view.open;
  if (!view.open) return;
  const close = (): void => {
    view.open = false;
    view.dirty = true;
  };
  modalScope(sheet, { label: "List", onClose: close });
  sheet.addChild(new Graphics().rect(0, 0, 390, 520).fill({ color: 0x000000, alpha: 0.6 }));
  sheet.addChild(new Graphics().roundRect(20, 40, 350, 440, 16).fill(0x18394d));
  const { rows, page, pages } = paginate(ITEMS, 4, view.page);
  rows.forEach((item, i) => {
    const row = sheet.addChild(button(item, 310));
    row.position.set(40, 70 + i * 56);
    control(row, { id: `pick-${item}`, label: `Pick ${item}`, onActivate: () => ((view.picked = item), close()) });
  });
  const more = sheet.addChild(button(`Page ${page + 1} / ${pages}`, 150));
  more.position.set(40, 410);
  control(more, { id: "page", label: `Next page, now ${page + 1} of ${pages}`, onActivate: () => ((view.page = (page + 1) % pages), (view.dirty = true)) });
  const shut = sheet.addChild(button("Close", 140));
  shut.position.set(210, 410);
  control(shut, { id: "close", label: "Close the list", onActivate: close });
}

game.on(ControlActivated, ({ id, via }) => logger.info(`activated ${id} by ${via}`));

game
  .addSystem(Schedule.Init, function mount() {
    pixi.renderer.layer("hud").addChild(hud);
    pixi.renderer.layer("sheet").addChild(sheet, rewards);
  }, { name: "demo.ui.mount" })
  .addSystem(Schedule.Update, function draw(_ctx: SystemCtx) {
    if (view.dirty) redraw();
    view.dirty = false;
  }, { name: "demo.ui.draw" });

await game.run();
