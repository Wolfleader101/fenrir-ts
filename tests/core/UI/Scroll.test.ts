import { afterEach, describe, expect, it, vi } from "vitest";
import { Container, Graphics } from "pixi.js";
import { Schedule, createTestGame, defineAction, inspect, type SystemCtx, type TestGame } from "@/index";
import { NullLogger } from "@/core/NullLogger";
import {
  ControlActivated,
  UiFocus,
  control,
  listControls,
  modalScope,
  moveFocus,
  panel,
  scrollInfo,
  scrollTo,
  scrollView,
  turnWheel,
  ui,
  type ScrollInfo,
  type ScrollViewOptions,
  type UiOptions,
} from "@/ui";

const Tab = defineAction("test.scroll.tab", ["Tab"]);
const Down = defineAction("test.scroll.down", ["ArrowDown"]);
const Up = defineAction("test.scroll.up", ["ArrowUp"]);
const PageDown = defineAction("test.scroll.pageDown", ["PageDown"]);
const PageUp = defineAction("test.scroll.pageUp", ["PageUp"]);
const Home = defineAction("test.scroll.home", ["Home"]);
const End = defineAction("test.scroll.end", ["End"]);
const Enter = defineAction("test.scroll.enter", ["Enter"]);
/** What a gameplay system bound to the same inputs would see. */
const GameTap = defineAction("test.scroll.gameTap", ["pointer.primary"]);

/** The window every test list shows through: x 20 to 220, y 100 to 300. */
const WINDOW = { x: 20, y: 100, width: 200, height: 200 };
const ROW = 40;

type ListOptions = Partial<ScrollViewOptions> & { rows?: number; controls?: boolean; rowOptions?: (i: number) => object };

/** Fills `content` with rows 40 tall, each a control when `controls` is set, and makes it a scroll view. */
function fill(content: Container, { rows = 30, controls = false, rowOptions, ...options }: ListOptions = {}): Container {
  content.x = WINDOW.x;
  for (let i = 0; i < rows; i++) {
    const row = content.addChild(new Graphics().rect(0, 0, 200, ROW - 4).fill(0xffffff));
    row.y = i * ROW;
    if (controls) control(row, { id: `row-${i}`, label: `Row ${i}`, ...rowOptions?.(i) });
  }
  // The last row's 4-unit gap is not drawn, so the content is rows * 40 - 4 tall.
  return scrollView(content, { id: "list", label: "Rewards", window: WINDOW, ...options });
}

const games: TestGame[] = [];
afterEach(async () => {
  for (const game of games.splice(0)) if (game.isRunning()) await game.stop();
});

async function setUp(options: Omit<UiOptions, "root"> = {}) {
  const root = new Container();
  const logger = new NullLogger();
  const warn = vi.spyOn(logger, "warn");
  const game = await createTestGame({ seed: 1, logger, plugins: [ui({ root, ...options })] });
  games.push(game);
  const seen = { gameTaps: 0, pageDowns: 0, activated: [] as string[] };
  game.on(ControlActivated, ({ id }) => void seen.activated.push(id));
  game.addSystem(Schedule.Update, function gameplay({ input }: SystemCtx) {
    if (input.pressed(GameTap)) seen.gameTaps++;
    if (input.pressed(PageDown)) seen.pageDowns++;
  });
  await game.start();
  game.input.focus();
  const key = (action: typeof Tab): void => {
    game.input.press(action);
    game.input.release(action);
    game.step(1 / 60, 2);
  };
  /** Presses at (x, from), moves to (x, to) a frame later, and holds there. */
  const dragTo = (from: number, to: number, x = 100): void => {
    game.input.pointerDown(x, from);
    game.step();
    game.input.pointerMove(x, to);
    game.step();
  };
  const offset = (id = "list"): number | undefined => scrollInfo(game, id)?.offset;
  return { root, game, warn, seen, key, dragTo, offset };
}

describe("scrollView: the window", () => {
  it("clips the content to the window with a mask beside it and puts it at the start offset", async () => {
    const { root, game, offset } = await setUp();
    const told: ScrollInfo[] = [];
    const list = fill(root.addChild(new Container()), { start: 120, onScroll: (_ctx, scroll) => void told.push(scroll) });
    game.step();

    expect(scrollInfo(game, "list")).toEqual({ id: "list", offset: 120, max: 30 * ROW - 4 - WINDOW.height });
    expect(list.y).toBe(WINDOW.y - 120);
    const mask = root.children.find((child) => child.label === "fenrir.ui.scrollMask") as Graphics;
    expect(list.mask).toBe(mask);
    expect(mask.getLocalBounds()).toMatchObject({ x: 20, y: 100, width: 200, height: 200 });
    // Told once, when it became live: a game draws its thumb from this.
    expect(told).toEqual([{ id: "list", offset: 120, max: 996 }]);
    expect(offset()).toBe(120);
    expect(inspect(game).resources["fenrir.UiControls"]).toMatchObject({ scrollViews: [{ id: "list", offset: 120, max: 996 }] });
  });

  it("does not scroll content that fits, clamps a start past the end, and rejects a view with no window", async () => {
    const { root, game } = await setUp();
    fill(root.addChild(new Container()), { rows: 3, start: 50 });
    fill(root.addChild(new Container()), { id: "long", start: 5000 });
    game.step();
    expect(scrollInfo(game, "list")).toEqual({ id: "list", offset: 0, max: 0 });
    expect(scrollInfo(game, "long")).toEqual({ id: "long", offset: 996, max: 996 });
    expect(scrollInfo(game, "missing")).toBeUndefined();
    expect(scrollTo(game, "missing", 10)).toBe(false);
    expect(() => scrollView(new Container(), { id: "x", label: "X" } as ScrollViewOptions)).toThrow(/window/);
    expect(() => scrollView(new Container(), { id: "", label: "X", window: WINDOW })).toThrow(TypeError);
  });

  it("takes contentHeight from the game when it draws only some rows", async () => {
    const { root, game } = await setUp();
    fill(root.addChild(new Container()), { rows: 6, contentHeight: 2000 });
    game.step();
    expect(scrollInfo(game, "list")!.max).toBe(1800);
  });

  it("scrollTo moves it, clamped, tells onScroll, and works right after drawing", async () => {
    const { root, game } = await setUp();
    const onScroll = vi.fn();
    const list = fill(root.addChild(new Container()), { onScroll });
    // Not stepped yet: the kit measures the content at the call.
    expect(scrollTo(game, "list", 300)).toBe(true);
    expect(list.y).toBe(WINDOW.y - 300);
    expect(onScroll).toHaveBeenLastCalledWith(expect.anything(), { id: "list", offset: 300, max: 996 });
    scrollTo(game, "list", -40);
    expect(scrollInfo(game, "list")!.offset).toBe(0);
    scrollTo(game, "list", 1e6);
    expect(scrollInfo(game, "list")!.offset).toBe(996);
    const calls = onScroll.mock.calls.length;
    game.step(1 / 60, 3);
    expect(onScroll).toHaveBeenCalledTimes(calls); // nothing changed, nothing told
  });
});

describe("scrollView: drag", () => {
  it("follows the pointer once it passes the threshold, keeps the press from the game, and stops at each end", async () => {
    const { root, game, seen, dragTo, offset } = await setUp({ reducedMotion: true });
    fill(root.addChild(new Container()));
    game.step();

    dragTo(250, 150);
    expect(offset()).toBe(92); // 100 moved, less the 8 it took to become a drag
    game.input.pointerMove(100, 120);
    game.step();
    expect(offset()).toBe(122);
    game.input.pointerMove(100, 5000); // dragged far down: stops at the top, no bounce
    game.step();
    expect(offset()).toBe(0);
    game.input.pointerMove(100, -5000);
    game.step();
    expect(offset()).toBe(996);
    game.input.pointerUp();
    game.step(1 / 60, 3);
    expect(offset()).toBe(996);
    expect(seen.gameTaps).toBe(0);
  });

  it("does not drag on a press that moves less than the threshold, sideways, or starts outside the window", async () => {
    const { root, game, seen, dragTo, offset } = await setUp({ dragThreshold: 20 });
    fill(root.addChild(new Container()));
    game.step();

    dragTo(250, 232);
    game.input.pointerUp();
    game.step();
    game.input.pointerDown(30, 200);
    game.step();
    game.input.pointerMove(210, 205);
    game.step();
    game.input.pointerUp();
    game.step();
    expect(offset()).toBe(0);
    expect(seen.gameTaps).toBe(0); // presses on the window are the kit's

    dragTo(350, 150); // starts below the window
    game.input.pointerUp();
    game.step();
    expect(offset()).toBe(0);
    expect(seen.gameTaps).toBe(1);
  });

  it("coasts on after a flick, slowing to a stop on a whole unit, and stops at the end without passing it", async () => {
    const { root, game, dragTo, offset } = await setUp();
    fill(root.addChild(new Container()));
    game.step();

    dragTo(250, 150);
    game.input.pointerUp();
    game.step();
    const released = offset()!;
    expect(released).toBeGreaterThan(92);
    const path = [released];
    for (let i = 0; i < 600; i++) {
      game.step();
      path.push(offset()!);
    }
    const end = path.at(-1)!;
    expect(end).toBeGreaterThan(released + 100);
    expect(end).toBeLessThan(996);
    expect(Number.isInteger(end)).toBe(true);
    // Never backwards, each frame's move no larger than the one before, and at rest long before the end.
    const moves = path.slice(1).map((y, i) => y - path[i]!);
    expect(moves.every((d) => d >= -0.5)).toBe(true);
    expect(moves.slice(1, 20).every((d, i) => d <= moves[i]!)).toBe(true);
    expect(path.at(-300)).toBe(end);

    scrollTo(game, "list", 950);
    dragTo(250, 150);
    game.input.pointerUp();
    game.step(1 / 60, 30);
    expect(offset()).toBe(996);
  });

  it("does not coast under reduced motion, after a cancel, or when the finger stopped before lifting", async () => {
    const reduced = await setUp({ reducedMotion: () => true });
    fill(reduced.root.addChild(new Container()));
    reduced.game.step();
    reduced.dragTo(250, 150);
    reduced.game.input.pointerUp();
    reduced.game.step(1 / 60, 10);
    expect(reduced.offset()).toBe(92);

    const { root, game, dragTo, offset } = await setUp();
    fill(root.addChild(new Container()));
    game.step();
    dragTo(250, 150);
    game.input.pointerCancel();
    game.step(1 / 60, 10);
    expect(offset()).toBe(92);

    dragTo(250, 150);
    game.step(1 / 60, 10); // held still
    game.input.pointerUp();
    game.step(1 / 60, 10);
    expect(offset()).toBe(184);
  });

  it("a press on a coasting list stops it and is not a tap", async () => {
    const { root, game, seen, dragTo, offset } = await setUp();
    fill(root.addChild(new Container()), { controls: true });
    game.step();
    dragTo(250, 150);
    game.input.pointerUp();
    game.step(1 / 60, 3);
    const moving = offset()!;

    game.input.pointerDown(100, 200);
    game.input.pointerUp();
    game.step(1 / 60, 2);
    const stopped = offset()!;
    expect(stopped).toBeGreaterThan(moving);
    game.step(1 / 60, 20);
    expect(offset()).toBe(stopped);
    expect(seen.activated).toEqual([]);
  });

  it("a press on a list that has slowed to a crawl stops it and is a tap as well", async () => {
    const { root, game, seen, dragTo, offset } = await setUp();
    fill(root.addChild(new Container()), { controls: true });
    game.step();
    dragTo(250, 150);
    game.input.pointerUp();
    game.step(1 / 60, 45);
    const crawling = offset()!;
    game.step();
    expect(offset()).toBeGreaterThan(crawling); // still moving

    game.input.pointerDown(100, 200);
    game.input.pointerUp();
    game.step(1 / 60, 2);
    expect(seen.activated).toHaveLength(1);
    const stopped = offset()!;
    game.step(1 / 60, 20);
    expect(offset()).toBe(stopped);
  });
});

describe("scrollView: tap versus drag", () => {
  it("a tap activates the control under it on the release, never on the press, even one set to activate on press", async () => {
    const { root, game, seen } = await setUp();
    fill(root.addChild(new Container()), { controls: true, rowOptions: () => ({ activateOn: "press" }) });
    game.step();

    game.input.pointerDown(100, 150); // row 1 shows at y 140 to 176
    game.step();
    expect(seen.activated).toEqual([]);
    game.input.pointerMove(100, 155); // a finger is never quite still
    game.step();
    game.input.pointerUp();
    game.step();
    expect(seen.activated).toEqual(["row-1"]);
    expect(game.resources.get(UiFocus)).toEqual({ id: "row-1", visible: false });
    expect(scrollInfo(game, "list")!.offset).toBe(0);
    expect(seen.gameTaps).toBe(0);
  });

  it("a press that moves past the threshold scrolls and activates nothing, even when it ends over the control it began on", async () => {
    const { root, game, seen, dragTo, offset } = await setUp({ reducedMotion: true });
    fill(root.addChild(new Container()), { controls: true });
    game.step();

    dragTo(150, 110);
    game.input.pointerMove(100, 150); // back where it started
    game.step();
    game.input.pointerUp();
    game.step(1 / 60, 2);
    expect(seen.activated).toEqual([]);
    expect(offset()).toBe(0); // 32 up, then back down past the top
  });

  it("does not hit controls outside the window, and a row cut by the edge is hit only on its visible part", async () => {
    const { root, game, seen } = await setUp();
    fill(root.addChild(new Container()), { controls: true, start: 20 });
    game.step();
    const tap = (y: number): void => {
      game.input.pointerDown(100, y);
      game.input.pointerUp();
      game.step(1 / 60, 2);
    };

    tap(95); // row 0 is drawn from 80 to 116, cut by the window's top at 100
    tap(310); // row 5 is drawn from 280 to 316, cut by the window's foot at 300
    tap(400); // row 8, wholly below
    expect(seen.activated).toEqual([]);
    expect(seen.gameTaps).toBe(3);
    tap(105);
    tap(295);
    expect(seen.activated).toEqual(["row-0", "row-5"]);
    // Still listed, for the keyboard: focus scrolls them into the window.
    expect(listControls(game)).toHaveLength(30);
  });
});

describe("scrollView: wheel", () => {
  it("scrolls the view under the pointer, adding up the turns of a frame, and says the page should stay still", async () => {
    const { root, game, offset } = await setUp();
    fill(root.addChild(new Container()));
    game.step();

    game.input.pointerMove(100, 200);
    game.step();
    expect(turnWheel(game, 120)).toBe(true);
    turnWheel(game, 30);
    game.step();
    expect(offset()).toBe(150);
    turnWheel(game, -5000);
    game.step();
    expect(offset()).toBe(0);
  });

  it("leaves the wheel to the page when the pointer is not over a view", async () => {
    const { root, game, offset } = await setUp();
    fill(root.addChild(new Container()));
    game.step();
    game.input.pointerMove(100, 400);
    game.step();
    expect(turnWheel(game, 120)).toBe(false);
    game.step();
    expect(offset()).toBe(0);
  });
});

describe("scrollView: keys", () => {
  it("a view with no controls takes focus itself and scrolls with the arrows, Page Up and Down, Home and End", async () => {
    const { root, game, key, offset } = await setUp();
    fill(root.addChild(new Container()));
    game.step();

    key(Tab);
    expect(game.resources.get(UiFocus)).toEqual({ id: "list", visible: true });
    key(Down);
    expect(offset()).toBe(40);
    key(Down);
    key(Up);
    expect(offset()).toBe(40);
    key(PageDown);
    expect(offset()).toBe(220); // most of a window
    key(PageUp);
    expect(offset()).toBe(40);
    key(End);
    expect(offset()).toBe(996);
    key(Down);
    expect(offset()).toBe(996);
    key(Home);
    expect(offset()).toBe(0);
    // Focus stays on the view: the arrows scroll it, they do not leave it.
    expect(game.resources.get(UiFocus).id).toBe("list");
    // A view is not a control: Enter does nothing, and it is not listed as one.
    key(Enter);
    expect(listControls(game)).toEqual([]);
  });

  it("claims a scroll key in its keydown only while it will act, and leaves it to the game otherwise", async () => {
    const { root, game, seen, key, offset } = await setUp();
    fill(root.addChild(new Container()));
    game.step();

    expect(game.input.press(PageDown)).toBe(false); // nothing focused: the page's own
    game.input.release(PageDown);
    game.step(1 / 60, 2);
    expect(offset()).toBe(0);
    expect(seen.pageDowns).toBe(1);

    key(Tab);
    expect(game.input.press(PageDown)).toBe(true);
    game.input.release(PageDown);
    game.step(1 / 60, 2);
    expect(offset()).toBe(180);
    expect(seen.pageDowns).toBe(1); // consumed
  });

  it("among controls the arrows move focus, and Page Down, Home and End scroll the view focus is in", async () => {
    const { root, game, key, offset } = await setUp({ arrows: "linear" });
    fill(root.addChild(new Container()), { controls: true });
    game.step();

    key(Down);
    key(Down);
    expect(game.resources.get(UiFocus).id).toBe("row-1");
    expect(offset()).toBe(0);
    key(PageDown);
    expect(offset()).toBe(180);
    expect(game.resources.get(UiFocus).id).toBe("row-1"); // focus does not move with the page
    key(End);
    expect(offset()).toBe(996);
    key(Home);
    expect(offset()).toBe(0);
  });

  it("acts on a focus key and a scroll key typed in one frame in that order", async () => {
    const { root, game, offset } = await setUp();
    fill(root.addChild(new Container()), { controls: true });
    game.step();
    game.resources.get(UiFocus).id = "row-10";
    game.step();
    expect(offset()).toBe(236);

    game.input.press(Tab); // to row 11, which the view would scroll to show
    game.input.release(Tab);
    game.input.press(End);
    game.input.release(End);
    game.step(1 / 60, 2);
    expect(game.resources.get(UiFocus).id).toBe("row-11");
    expect(offset()).toBe(996);
  });

  it("turns a scroll key off with an empty list", async () => {
    const { root, game, key, offset } = await setUp({ keys: { pageDown: [], scrollDown: [] } });
    fill(root.addChild(new Container()));
    game.step();
    key(Tab);
    key(PageDown);
    key(Down); // now the kit's next key: no control to move to
    expect(offset()).toBe(0);
    key(End);
    expect(offset()).toBe(996);
  });
});

describe("scrollView: focus", () => {
  it("scrolls a control that takes focus into the window, by Tab, moveFocus or UiFocus", async () => {
    const { root, game, key, offset } = await setUp();
    fill(root.addChild(new Container()), { controls: true });
    game.step();

    for (let i = 0; i < 5; i++) key(Tab); // rows 0 to 4 fit
    expect(offset()).toBe(0);
    key(Tab); // row 5 is drawn from 300 to 336
    expect(game.resources.get(UiFocus).id).toBe("row-5");
    expect(offset()).toBe(36);
    const row5 = listControls(game).find((info) => info.id === "row-5")!.bounds;
    expect(row5.y + row5.height).toBe(WINDOW.y + WINDOW.height);

    game.resources.get(UiFocus).id = "row-20";
    game.step();
    expect(offset()).toBe(20 * ROW + 36 - WINDOW.height);
    game.resources.get(UiFocus).id = "row-2";
    game.step();
    expect(offset()).toBe(2 * ROW); // a row above comes to the window's top

    expect(moveFocus(game, 1)).toBe("row-3");
    game.step();
    expect(offset()).toBe(2 * ROW); // already in the window: nothing moves
  });

  it("does not pull a row back into the window while the player scrolls away from it, or on a tap", async () => {
    const { root, game, seen, key, offset } = await setUp();
    fill(root.addChild(new Container()), { controls: true });
    game.step();
    key(Tab);
    game.input.pointerMove(100, 200);
    turnWheel(game, 400);
    game.step(1 / 60, 3);
    expect(offset()).toBe(400);

    scrollTo(game, "list", 20);
    game.input.pointerDown(100, 295); // row 5, cut by the window's foot
    game.input.pointerUp();
    game.step(1 / 60, 2);
    expect(seen.activated).toEqual(["row-5"]);
    expect(offset()).toBe(20);
  });
});

describe("scrollView: redraw", () => {
  it("keeps the offset when the content is cleared and rebuilt, and when the container is replaced", async () => {
    const { root, game, offset } = await setUp();
    const onScroll = vi.fn();
    const list = fill(root.addChild(new Container()), { onScroll });
    game.step();
    scrollTo(game, "list", 300);
    const calls = onScroll.mock.calls.length;

    // Cleared in one system and rebuilt later in the frame, as a redraw from new state does.
    for (const child of list.removeChildren()) child.destroy();
    expect(offset()).toBe(0); // nothing to scroll while it is empty,
    fill(list, { onScroll, start: 999 }); // and start is only for a view that was not there
    game.step();
    expect(offset()).toBe(300);
    expect(list.y).toBe(WINDOW.y - 300);

    // Replaced by another container with the same id: the mask goes with the old one.
    const oldMask = list.mask as Graphics;
    for (const child of root.removeChildren()) child.destroy({ children: true });
    const next = fill(root.addChild(new Container()), { onScroll });
    game.step();
    expect(offset()).toBe(300);
    expect(next.y).toBe(WINDOW.y - 300);
    expect(oldMask.destroyed).toBe(true);
    expect(next.mask).not.toBe(oldMask);
    expect(root.children.filter((child) => child.label === "fenrir.ui.scrollMask")).toEqual([next.mask]);
    expect(onScroll).toHaveBeenCalledTimes(calls); // the redraws moved nothing
  });

  it("clamps the offset when the content shrinks, and tells the game", async () => {
    const { root, game, offset } = await setUp();
    const onScroll = vi.fn();
    const list = fill(root.addChild(new Container()), { onScroll });
    game.step();
    scrollTo(game, "list", 900);
    for (const child of list.removeChildren()) child.destroy();
    fill(list, { rows: 10, onScroll });
    game.step();
    expect(offset()).toBe(196);
    expect(onScroll).toHaveBeenLastCalledWith(expect.anything(), { id: "list", offset: 196, max: 196 });
  });

  it("keeps the offset while a sheet opens over it, and starts again once the view has been gone a frame", async () => {
    const { root, game, dragTo, offset } = await setUp({ reducedMotion: true });
    const list = fill(root.addChild(new Container()), { start: 80 });
    const sheet = modalScope(root.addChild(new Container()), { label: "Reward" });
    sheet.visible = false;
    game.step();
    scrollTo(game, "list", 300);

    sheet.visible = true;
    game.step();
    dragTo(250, 150); // blocked by the sheet
    game.input.pointerUp();
    game.step();
    expect(offset()).toBe(300);
    sheet.visible = false;
    game.step();
    expect(offset()).toBe(300);

    list.visible = false;
    game.step();
    expect(offset()).toBeUndefined();
    expect(root.children.some((child) => child.label === "fenrir.ui.scrollMask")).toBe(false);
    list.visible = true;
    game.step();
    expect(offset()).toBe(80);
  });

  it("warns once about an id a control already has, ignores a view inside a view, and leaves nothing behind after stop()", async () => {
    const { root, game, warn } = await setUp();
    const list = fill(root.addChild(new Container()), { rows: 2 });
    const inner = scrollView(list.addChild(new Container()), { id: "inner", label: "Inner", window: WINDOW });
    control(root.addChild(new Graphics().rect(0, 0, 10, 10).fill(0)), { id: "list", label: "Clash" });
    game.step(1 / 60, 2);
    expect(warn).toHaveBeenCalledOnce();
    expect(scrollInfo(game, "inner")).toBeUndefined();
    expect(inner.mask).toBeFalsy();

    await game.stop();
    expect(list.mask).toBeFalsy();
    expect(root.children.some((child) => child.label === "fenrir.ui.scrollMask")).toBe(false);
    expect(inspect(game).resources["fenrir.UiControls"]).toMatchObject({ scrollViews: [] });
  });
});

describe("panel", () => {
  /** A list with a bar pinned over its foot, y 260 to 300, holding one button. */
  async function withBar() {
    const made = await setUp({ reducedMotion: true });
    const { root, game } = made;
    fill(root.addChild(new Container()), { controls: true });
    const bar = panel(root.addChild(new Container()));
    bar.position.set(20, 260);
    bar.addChild(new Graphics().rect(0, 0, 200, 40).fill(0x222222));
    const claim = bar.addChild(new Graphics().rect(0, 0, 60, 30).fill(0xffffff));
    claim.position.set(130, 5);
    control(claim, { id: "claim", label: "Claim all" });
    game.step();
    return made;
  }

  it("takes a press over a scroll view: a drag that starts on it does not scroll the list underneath", async () => {
    const { game, seen, dragTo, offset } = await withBar();
    dragTo(280, 150);
    game.input.pointerMove(100, 120);
    game.step();
    game.input.pointerUp();
    game.step();
    expect(offset()).toBe(0);
    expect(seen.gameTaps).toBe(0); // kept from the game too

    // A flick off the bar before the next frame is still the bar's: the press counts where it went down.
    game.input.pointerDown(100, 280);
    game.input.pointerMove(100, 150);
    game.step();
    game.input.pointerMove(100, 100);
    game.step();
    game.input.pointerUp();
    game.step();
    expect(offset()).toBe(0);

    // A press on the list that lifts, and a press on the bar that moves, all before the next frame
    // (a long frame): the second press is not the first one dragging.
    game.input.pointerDown(100, 200);
    game.step();
    game.input.pointerUp();
    game.input.pointerDown(100, 280);
    game.input.pointerMove(100, 120);
    game.step();
    game.input.pointerUp();
    game.step();
    expect(offset()).toBe(0);

    // Failure path of the same gesture: started just above the bar, it scrolls.
    dragTo(255, 150);
    game.input.pointerUp();
    game.step();
    expect(offset()).toBe(97);
  });

  it("covers the controls under it, lets its own controls work, and takes the wheel", async () => {
    const { game, seen, offset } = await withBar();
    const tap = (x: number, y: number): void => {
      game.input.pointerDown(x, y);
      game.input.pointerUp();
      game.step(1 / 60, 2);
    };
    tap(50, 270); // row 4 is drawn under the bar here
    expect(seen.activated).toEqual([]);
    tap(170, 280);
    expect(seen.activated).toEqual(["claim"]);
    tap(50, 250); // row 3, above the bar
    expect(seen.activated).toEqual(["claim", "row-3"]);
    expect(seen.gameTaps).toBe(0);

    game.input.pointerMove(50, 280);
    game.step();
    expect(turnWheel(game, 100)).toBe(false);
    game.step();
    expect(offset()).toBe(0);
  });

  it("uses hitArea when given, and blocks a plain control drawn below it", async () => {
    const { root, game, seen } = await setUp();
    control(root.addChild(new Graphics().rect(0, 0, 100, 100).fill(0)), { id: "under", label: "Under" });
    panel(root.addChild(new Container()), { hitArea: { x: 0, y: 0, width: 50, height: 100 } });
    game.step();
    const tap = (x: number): void => {
      game.input.pointerDown(x, 50);
      game.input.pointerUp();
      game.step(1 / 60, 2);
    };
    tap(25);
    expect(seen.activated).toEqual([]);
    tap(75);
    expect(seen.activated).toEqual(["under"]);
  });
});
