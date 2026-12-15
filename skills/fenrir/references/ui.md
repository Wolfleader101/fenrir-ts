# UI controls

The full rules for `fenrir-ts/ui`: controls, modal scopes, scroll views, panels, focus and accessibility. Start at [SKILL.md](../SKILL.md); signatures are in [the API reference](../api/README.md). A fragment that uses `game` means the game `createGame` or `createTestGame` returned.

## UI controls

`fenrir-ts/ui` turns Pixi nodes the game drew into buttons: tappable, focusable with the keyboard, described to screen readers through the canvas, and gone when the node is destroyed. The game draws every pixel; the kit adds no DOM elements and patches no class. Its peer is `pixi.js`, and a game that does not import it ships none of its code.

```ts
import { Schedule, createGame, type SystemCtx } from "fenrir-ts";
import { pixi2d } from "fenrir-ts/2d";
import { ControlActivated, control, modalScope, paginate, ui } from "fenrir-ts/ui";
import { Container, Graphics } from "pixi.js";

const pixi = pixi2d({ design: { width: 390, minHeight: 520 }, layers: ["world", "overlay"] });
const canvas = document.querySelector<HTMLCanvasElement>("#game")!;
const game = await createGame({ canvas, plugins: [pixi, ui({ pixi, summary: "Town" })] });

const shop = { open: true, page: 0, coins: 40, dirty: true };
const ITEMS = ["sword", "shield", "potion", "bow", "arrows"];
const sheet = new Container();

function drawShop(ctx: SystemCtx): void {
  for (const child of sheet.removeChildren()) child.destroy({ children: true }); // rebuilt from state
  sheet.visible = shop.open;
  if (!shop.open) return;
  modalScope(sheet, { label: "Shop", onClose: () => ((shop.open = false), (shop.dirty = true)) });
  const { rows, page, pages } = paginate(ITEMS, 3, shop.page);
  rows.forEach((item, i) => {
    const row = sheet.addChild(new Graphics().roundRect(0, 0, 300, 48, 8).fill(0x2b5d7a));
    row.position.set(45, 80 + i * 60);
    control(row, { id: `buy-${item}`, label: `Buy ${item}, 50 coins`, disabled: shop.coins < 50, onActivate: () => ctx.logger.info(`bought ${item}`) });
  });
  const next = sheet.addChild(new Graphics().circle(0, 0, 24).fill(0x3b6d8a));
  next.position.set(345, 300);
  control(next, { id: "next-page", label: `Page ${page + 1} of ${pages}`, hitArea: { x: 0, y: 0, radius: 32 }, onActivate: () => ((shop.page = page + 1), (shop.dirty = true)) });
}

game.on(ControlActivated, ({ id, via }) => game.logger.debug(`${id} by ${via}`)); // a click sound, analytics
game
  .addSystem(Schedule.Init, function mountShop() {
    pixi.renderer.layer("overlay").addChild(sheet);
  })
  .addSystem(Schedule.Update, function redrawShop(ctx: SystemCtx) {
    if (shop.dirty) drawShop(ctx);
    shop.dirty = false;
  });
await game.run();
```

- **Plugin.** `ui({ pixi, layers?, keys?, arrows?, tapFocus?, blurFocus?, focusRing?, summary?, hint?, actions?, onAction? })`, listed after `pixi2d` and given that plugin, so the kit reaches its `root` and `backdrop` without `pixi2d` carrying any code for it. Without it, `createGame` rejects with a message that says so. A test game, which has no renderer, passes `ui({ root })`: a container whose units are the logical units the pointer reports. Each frame the kit walks every visible node under `backdrop` and `root`, every layer's sprites included, so its cost grows with the scene. `layers: ["hud", "menus"]` narrows the walk to those `pixi2d({ layers })` containers, plus `backdrop` when `"fenrir.backdrop"` is listed, so it costs what the UI does; an unknown name makes `createGame` reject, naming the layers `pixi2d` has. Hit testing and `bounds` stay in `root`'s logical units.
- **Controls.** `control(node, { id, label, onActivate?, disabled?, hitArea?, order?, activateOn?, passThrough? })` returns `node`. A control is live while its node is under `root` or `backdrop` (with `layers`, under a listed layer: a control in another layer or added straight to `root` is not live, and the kit does not warn) and it and every ancestor are `visible` and `renderable`. The kit keeps no list of controls: options are held against the node in a `WeakMap`, and each frame it walks the display tree for live ones (every visible node, unless `layers` narrows it), so clearing and redrawing a sheet every state change leaves nothing behind. Calling `control` again on a node replaces its options.
- **A button with a label** is a `Container` holding its `Graphics` and `Text`, with `control` on the container: Pixi 8 warns when children are added to a `Graphics` or `Sprite`, and the container's bounds cover both.
- **Controls that run headless.** `Container`, `Graphics`, `control` and `modalScope` need no renderer, but Pixi `Text` measures itself with a DOM canvas. So build a sheet's shapes and controls in a module the tests import, and add the labels in the browser entry. Build the nodes at setup and mount them from an `Init` system: `fenrir.pixi.init` runs first in `Init`, so the layers exist there, and a test game mounts the same nodes under its `ui({ root })` container.

  ```ts
  // pauseSheet.ts: imported by the game and its tests, no Text
  import { Container, Graphics } from "pixi.js";
  import { control, modalScope } from "fenrir-ts/ui";

  export function buildPauseSheet(onResume: () => void): Container {
    const sheet = modalScope(new Container({ visible: false }), { label: "Paused", onClose: onResume, focus: "myGame.resume" });
    const resume = sheet.addChild(new Container({ y: 300 }));
    resume.addChild(new Graphics().roundRect(0, 0, 160, 48, 8).fill(0x335566));
    control(resume, { id: "myGame.resume", label: "Resume", onActivate: onResume });
    return sheet;
  }

  // main.ts: the browser entry adds the labels and mounts the sheet once the layers exist
  //   const sheet = buildPauseSheet(resume);
  //   sheet.children[0]!.addChild(new Text({ text: "Resume" }));
  //   game.addSystem(Schedule.Init, function mountPause() { pixi.renderer.layer("menus").addChild(sheet); });
  // a test mounts it under the test game's root instead: root.addChild(buildPauseSheet(resume))
  ```

- **Hit areas** come from the node's local bounds (children included) unless `hitArea` gives a rectangle `{ x, y, width, height }` or a circle `{ x, y, radius }` in the node's own units; Pixi's `Rectangle` and `Circle` fit. Points are tested in the node's space, so scaled, rotated and nested nodes, the `Viewport` design frame, letterboxing and resizes all line up with what is drawn. Where controls overlap, the one drawn on top wins. Only controls take taps: a node that is not a control, drawn over one, does not block it. To block taps under an overlay, make the overlay a `modalScope`, or a `panel` when it is not modal (see "Scroll views and panels").
- **Pointer.** A control activates when the primary pointer goes down and comes up over it, in the frame that reports the release. The press counts where it went down, even if the pointer has moved on by the time the frame reads it. The press is consumed (`input.consumePointer()`), so systems after `fenrir.ui.preUpdate` do not see a tap that hit a control. A press that slides off, or one the browser cancels (`pointer.cancelled`), activates nothing. The cursor is `pointer` over an enabled control. A quick second press, even in the very next frame, is a new tap.
- **Press-time and pass-through controls.** `activateOn: "press"` activates in the frame of the press, for a button that times a tap; sliding off or a cancel then changes nothing. `passThrough: true` leaves the press unconsumed, so gameplay still sees `pressed`, even inside a modal scope; the control still takes focus, is labelled and activates as `activateOn` says. With `passThrough`, Enter, NumpadEnter or Space on the focused control is left unconsumed too, so gameplay sees the key as its own press. A press the kit took this way, by key or pointer, does not also go to `onAction`. Together they make a focusable, labelled gameplay button whose tap or key the game also times.
- **Keyboard.** Tab and Shift+Tab move focus in display order (depth first, back to front), then by `order` (lower first, default 0). Tab is kept on the canvas while there is a control to move to and leaves it past either end, decided inside the `keydown` with `input.onDown`. A Tab typed after another press the kit reads (one of its keys, a pointer press or one of `actions`) and before the next frame stays on the canvas, since that press acts first and may move focus or open a sheet; Tabs still waiting for the frame are counted, so a second Tab past the last control still leaves. Inside an open modal scope Tab works the same way: it moves through the scope's controls, and past the last one it is not claimed, so focus goes to none and the browser moves on; the next Tab into the canvas lands on the first control again. It does not cycle inside the scope. For a dialog the player cycles with the keyboard, use the arrows, which wrap. The arrows move focus too, wrapping, but only once a control has focus or a modal scope is open, so a game can use them for movement. `next` is ArrowDown and ArrowRight, `previous` is ArrowUp and ArrowLeft. `arrows: "linear"` makes them stop at the first and last control and work from no focus (`next` goes to the first control, `previous` to the last); they are then the kit's whenever a control is live. `arrows: "clear"` is the same, except that past the first or last control focus goes to none, still on the canvas, and the next arrow starts again from no focus. Enter, NumpadEnter and Space activate the focused control and are consumed (unless it is `passThrough`); with nothing focused they are the game's. Change the keys with `ui({ keys: { tab, next, previous, activate, close } })`; an empty list turns one off. The scroll keys (`scrollUp`, `scrollDown`, `pageUp`, `pageDown`, `home`, `end`) are set the same way: see "Scroll views and panels".
- **One ordered pass.** The kit reads its keys and pointer presses in `fenrir.ui.preUpdate`, in the order they arrived (`input.edges`). Give it the game's own keys with `actions` and `onAction(ctx, action)` and they join that pass: for each press of one, in typed order, the kit calls `onAction`, then reads the display tree again, so a sheet drawn there is live for the next key. Enter that opens a sheet and an Escape typed after it in the same frame open and then close it. A key the kit uses acts first under its own rules (Enter on a focused control activates it and never reaches `onAction`). Return `true` to consume the press; otherwise later systems see it too.
- **Focus.** `UiFocus` (`fenrir.UiFocus`) is `{ id, visible }`: set `id` to move focus. It survives a redraw when a control with the same id is live again by the next frame, and is cleared otherwise. It is also cleared each time the kit reads the display tree (after each activation, `onClose` and `onAction`, and at the start and end of the pass) and finds its control blocked by a modal scope, so a HUD control's Enter that opens a sheet and an Escape that closes it in one frame leave nothing focused, as they would a frame apart. A tap focuses the control without showing the ring (`visible: false`), and a tap elsewhere keeps focus; `tapFocus: "clear"` makes every press clear focus instead, so Enter after a tap is the game's again. While the canvas lacks keyboard focus, focus is kept and the ring hidden; `blurFocus: "clear"` clears it instead, in every frame that starts blurred, so returning to the canvas starts from no focus. A key shows the ring. `moveFocus(game, delta, wrap?)` moves focus as an arrow does, from a system (`moveFocus(ctx, 1)`) or a test, and returns the focused id. The default ring is a rounded rectangle drawn above everything in `root` while the canvas has keyboard focus; `focusRing: (ring, bounds, control) => ...` draws your own into a cleared `Graphics`, and `focusRing: false` draws none.
- **Disabled controls** take focus and taps (so a tap on a greyed button does not fall through to the game) and never activate: no `onActivate`, no `ControlActivated`. Screen readers hear ", unavailable".
- **Duplicate ids.** Ids must be unique among live controls. A later live control with an id already seen, in display order, is ignored, and the kit warns once per id.
- **Modal scopes.** `modalScope(node, { label, onClose? })` makes a container modal while it is live: only controls inside it take taps, focus and `activateControl`; every tap, inside or out, is kept from the game; Escape calls `onClose` (the game hides or destroys the node) and is consumed. With no scope open the kit leaves Escape alone, so the game's own action on Escape (open the pause sheet) still sees it; once the sheet's scope is live, the next Escape closes it and does not reach that action. Keys are not blocked: the game's own key actions still reach gameplay while a scope is open, so gate them on the game's own state (`runIf: inState(Pause, "running")`).
- **Gameplay keys next to controls.** The kit's keys are Tab, the arrows (once a control has focus or a scope is open), and Enter, NumpadEnter and Space (while a control has focus), and it consumes each one it acts on. A game that also plays with the arrows or Space loses them once a tap or Tab has focused a HUD control. Give the kit other keys or none (`ui({ pixi, keys: { next: [], previous: [] } })`), clear focus on taps (`tapFocus: "clear"`) or when the canvas loses focus (`blurFocus: "clear"`), or mark a gameplay button `passThrough`. Scopes nest: the one that became live last is on top, and the one below takes over when it ends. Focus belongs to the scope it was in: when another scope comes on top, a control there with the same id (a shared `close`, say) does not inherit it. `modalScope(node, { focus: "close" })` focuses that control each time the scope comes on top; setting `UiFocus.id` to a different id after the change also works. Redrawing the same scope node keeps focus.
- **Activation.** `onActivate(ctx, via)` runs first, then `ControlActivated { id, via }` is sent, where `via` is `"pointer"`, `"key"` or `"call"`. Both run inside `fenrir.ui.preUpdate`, as do `onClose` and the state hooks a `states.set` there triggers, so they run after `fenrir.motion.preUpdate` (when `motion()` is listed first): a pause they set (`MotionSettings.pausedAll`) holds from the next frame.
- **Order against game systems.** `fenrir.ui.preUpdate` runs in `PreUpdate`, before the game's own `PreUpdate` systems, so taps on controls are consumed before gameplay reads them. A game system that must see a press first passes `{ before: "fenrir.ui.preUpdate" }`. Controls drawn in `Update` are hit-tested from the next frame, where they are what the player sees. The ring, cursor and accessibility output are written by `fenrir.ui.postUpdate`, after `Update` and before the renderer, and by `fenrir.ui.postInit`, before the game's `PostInit` systems, so a scope opened or focus moved in `Update`, and controls drawn at `Init`, are in the frame that is drawn. A game that draws controls later and renders itself, such as in a `PostInit` system that draws the first frame, calls `syncUi(ctx)` before rendering. A control hidden in `Update` through `Display2D.visible` disappears from the screen that frame, but the ring, cursor and accessibility output still show it for one more frame, because `Display2D` reaches the node in `fenrir.pixi.postUpdate`, after the kit's output; set `node.visible = false`, or remove the node, where they must change in the same frame. Taps are not affected.
- **Accessibility** goes through the canvas only: `aria-label` is the top modal scope's label, else `summary` (a string, or `(ctx) => string | undefined` read each frame, which returns nothing to fall back), else the canvas's own; `aria-description` is `Focused: <label>` or, while nothing has focus, `hint`. Both are restored when the run stops. The engine already makes the canvas focusable (`tabindex="0"`) when a run starts. The kit is tested in jsdom and in desktop Chromium only. Not verified: whether screen readers (NVDA, JAWS, VoiceOver, TalkBack) announce these attributes on a canvas with no `role`, real phones and tablets (touch timing, safe areas, iOS Safari), host webviews, and where Tab goes past the canvas on a page with other focusable elements.
- **Paging.** `paginate(rows, capacity, page)` returns `{ rows, page, pages }` with `page` clamped into range, so a list that shrank shows its last page. It is a pure function: the game draws one page and a next button. Use it for a short list of tappable rows where a page at a time reads well, such as a shop. Use `scrollView` (below) where the player should see the run of rows move under a finger: a long track, a log, rows of mixed height.
- **Tests.** Everything works in `createTestGame` with `ui({ root })` and `TestInput`: `pointerDown(x, y)` and `pointerUp()`, and `press(action)` with actions bound to the same keys. `activateControl(game, id)` activates as a tap would and returns whether it did; `listControls(game)` returns `{ id, label, disabled, focused, blocked, bounds }` in focus order, with `bounds` in logical units for `logicalToScreen` in a browser test. `inspect(game)` shows `fenrir.UiControls` as `{ modal, controls, scrollViews }`: `controls` is that list, `modal` the top scope's label, or `null`, and `scrollViews` each live view's `{ id, offset, max }`. A scroll view is driven the same way: `pointerDown`, `pointerMove` and `pointerUp` with a `step` between them drag it, `turnWheel(game, y)` from `fenrir-ts/ui` wheels the view under the pointer (move it there first with `pointerMove`) and returns whether one was there, and `scrollInfo(game, id)` reads where it is.

## Scroll views and panels

`scrollView(content, options)` makes a container of rows the game drew scroll up and down inside a window. The game still draws every pixel: the rows, a thumb if it wants one, anything pinned over the list. The kit clips the content, moves it, and handles the drag, the wheel, the keys and focus.

```ts
import { Schedule, createGame, type SystemCtx } from "fenrir-ts";
import { pixi2d } from "fenrir-ts/2d";
import { control, panel, scrollView, ui, type ScrollInfo } from "fenrir-ts/ui";
import { Container, Graphics } from "pixi.js";

const pixi = pixi2d({ design: { width: 390, minHeight: 520 }, layers: ["world", "overlay"] });
const canvas = document.querySelector<HTMLCanvasElement>("#game")!;
const game = await createGame({ canvas, plugins: [pixi, ui({ pixi, summary: "Rewards" })] });

const ROW = 56;
const WINDOW = { x: 20, y: 80, width: 340, height: 5 * ROW };
const rewards = { claimed: new Set<number>(), dirty: true };
const sheet = new Container();
const thumb = new Graphics();

// The game draws the thumb; the kit says where the list is, at first and each time it moves.
function drawThumb(_ctx: SystemCtx, { offset, max }: ScrollInfo): void {
  const length = (WINDOW.height * WINDOW.height) / (WINDOW.height + max);
  const y = WINDOW.y + (max ? (offset / max) * (WINDOW.height - length) : 0);
  thumb.clear().roundRect(WINDOW.x + WINDOW.width + 6, y, 4, length, 2).fill(0xffffff);
}

function drawRewards(): void {
  for (const child of sheet.removeChildren()) if (child !== thumb) child.destroy({ children: true }); // rebuilt from state
  const list = sheet.addChild(new Container({ x: WINDOW.x }));
  for (let i = 0; i < 30; i++) {
    const claimed = rewards.claimed.has(i);
    const row = list.addChild(new Graphics().roundRect(0, 0, WINDOW.width, ROW - 8, 8).fill(claimed ? 0x335544 : 0x2b5d7a));
    row.y = i * ROW;
    control(row, { id: `reward-${i}`, label: `Reward ${i + 1} of 30`, disabled: claimed, onActivate: () => void (rewards.claimed.add(i), (rewards.dirty = true)) });
  }
  // Opens at row 12. After that the offset is kept under the id, so this redraw does not move the list.
  scrollView(list, { id: "rewards", label: "Rewards, 30 rows", window: WINDOW, start: 12 * ROW, onScroll: drawThumb });
  // A bar pinned over the list's foot: a drag that starts on it does not scroll the list under it.
  panel(sheet.addChild(new Graphics().rect(WINDOW.x, WINDOW.y + WINDOW.height - 40, WINDOW.width, 40).fill(0x10222e)));
  sheet.addChild(thumb);
}

game
  .addSystem(Schedule.Init, function mountRewards() {
    pixi.renderer.layer("overlay").addChild(sheet);
  })
  .addSystem(Schedule.Update, function redrawRewards() {
    if (rewards.dirty) drawRewards();
    rewards.dirty = false;
  });
await game.run();
```

- **Scroll or page.** `paginate` for a short list a page at a time; `scrollView` when the rows should move under a finger. A scroll view draws every row each frame behind a mask, so it suits lists of tens of rows. For hundreds, draw only the rows near the window from `onScroll` and give `contentHeight`.
- **The view.** `scrollView(content, { id, label, window, contentHeight?, start?, onScroll? })` returns `content`. `window` is `{ x, y, width, height }` in the units of the content's parent. The kit sets `content.y` to `window.y - offset` (leave `y` to it; `x` is the game's) and clips the content to the window with a `Graphics` mask labelled `fenrir.ui.scrollMask`, which it adds next to the content and removes with it. The clip is hard: a row cut by the window's edge shows its visible part. Draw a fade over the edge yourself if you want one. Like a control, a view is live while its node is in the scene and visible, and the kit keeps its options against the node. A view inside another view is ignored. Vertical only.
- **Content height** is the lowest bottom edge among the content's children (each child's `y` plus its local bounds, rotation ignored), so rows of mixed height need nothing. `contentHeight` overrides it. `max`, the largest offset, is the content's height less the window's, and 0 when the content fits, in which case nothing drags. Do not measure the content with `content.getLocalBounds()`: Pixi clips a masked container's bounds to its mask.
- **Offset.** The offset is kept under the view's `id`, not on the node, as focus is kept by control id. Clearing and rebuilding the rows, or replacing the content container with a new one that has the same id, leaves the list where it was, and a sheet opened over the list and closed again does too. It is kept while a view with that id is live at the end of each frame (`fenrir.ui.postUpdate`); a view that has been gone for a frame starts again from `start`, so a game that swaps sub-pages keeps the offset `onScroll` gave it and passes it as `start`. `start` is used only when the view was not live the frame before, and is clamped. `scrollTo(game, id, offset)` moves a live view with no animation and returns false when none is live; `scrollInfo(game, id)` returns `{ id, offset, max }`, measured at the call, so it is right straight after drawing. Both take `game` or `ctx`.
- **`onScroll(ctx, { id, offset, max })`** is called when the view first becomes live and each time `offset` or `max` changes, and not for a redraw that changes neither. Draw the thumb there, or mark rows to redraw. An offset past a list that shrank is clamped at the end of the frame, so rows cleared in one system and rebuilt in a later one, in the same frame, keep their place.
- **Drag.** A press in the window that moves more than `ui({ dragThreshold })` logical units up or down (default 8) becomes a drag: the content follows the pointer from there and the press activates nothing, even if it ends over the control it began on. On release the list coasts on, slowing, and stops at either end with no bounce. A press on a coasting list stops it and is not a tap. A cancelled pointer stops it where it is. Every press in a window is consumed, so gameplay does not see it.
- **Taps inside.** A control inside a view activates on a press and release that stay within the threshold, in the frame that reports the release, as elsewhere. `activateOn: "press"` is ignored inside a view: a press there may be the start of a drag. A control is hit only inside the window: rows scrolled out of it take no taps, a row cut by the edge is hit on its visible part, and a press beside the window is the game's. `listControls` still lists every row, with `bounds` where it is drawn.
- **Wheel.** The wheel scrolls the view under the pointer by the distance the wheel reports, converted from CSS pixels to design units, and stops any coasting. The kit listens for `wheel` on the canvas itself (the engine's input has no wheel) and calls `preventDefault()` only there, so the page does not scroll with the list; elsewhere the wheel is the page's. The turns of one frame are added up and applied in `fenrir.ui.preUpdate`. A wheel turned with Ctrl held, the browser's zoom, is left alone.
- **Keys.** With focus in a view, Page Up and Page Down scroll it by most of a window, and Home and End go to its ends; the kit claims and consumes them. With focus elsewhere they are left to the game and the page. The arrows depend on what the view holds. A view with controls: the kit's `next` and `previous` move focus through the rows, as anywhere, and the focused row is scrolled into the window. A view with no controls takes focus itself, in display order with the controls, by Tab or a tap; Up and Down then scroll it 40 units a press and do not leave it (Tab does), and its `label` is read as `Focused: <label>`. One press scrolls one step: holding a key does not repeat. Change the keys with `ui({ keys: { scrollUp, scrollDown, pageUp, pageDown, home, end } })`.
- **Focus into view.** When focus moves to a control inside a view, by Tab, an arrow, `moveFocus` or setting `UiFocus.id`, the view scrolls just far enough to show all of it. It does this once per focus change: scrolling away from the focused row afterwards is left alone, and a tap never moves the list.
- **Panels.** `panel(node, { hitArea? })` makes a node take the pointer: a press or the wheel on it does not reach the controls and scroll views drawn below it, and the press is consumed. Controls inside the panel, or drawn after it, work as usual. Use it for a bar pinned over a list, a toast, or any overlay that should block what is under it without being modal. Its area is the node's local bounds unless `hitArea` is given. A scroll view's window blocks the same way: controls drawn under it are not hit through the gaps between rows.
- **Reduced motion.** Under `prefers-reduced-motion: reduce`, read at each release, a drag stops where the pointer leaves it: no coasting. `ui({ reducedMotion })` overrides it with a boolean or `(ctx) => boolean`, for a game with its own setting. Focus and key scrolling never animate.
- **Modal scopes.** A view outside the top scope takes no drag, wheel or keys, like a control. Its offset is kept.
- **Accessibility.** The kit cannot read rows the game drew, and the canvas describes only the focused thing. Say what the whole list holds in the view's `label` (`"Rewards, 30 rows"`) or in the scope's label or `summary`, and give each row control a label that places it (`"Reward 4 of 30, claimed"`).
- **Not verified, and not built.** Drag and coasting are tested headless and with jsdom's events only: not on a real phone, where touch timing and frame pacing differ. Sideways and two-axis scrolling, nested views, pinch, a built-in scrollbar, pull-to-refresh, key repeat and row recycling do not exist.

**Migrating hand-rolled canvas buttons.** A game that keeps its own list of button rectangles, hit-tests `ctx.input.pointer` against them and tracks a focused index:

1. Replace each `{ x, y, width, height, onTap }` entry with `control(node, { id, label, onActivate })` on the node that draws it; drop the rectangle, the list and the hit test.
2. Replace the hand-kept focus index with `UiFocus`, the Tab and arrow handling with the kit's keys, and the game's own `onDown(Tab)` handler with nothing.
3. Wrap each sheet or dialog in `modalScope(sheet, { label, onClose })` and delete the code that ignored taps behind it and handled Escape.
4. Replace the focus-ring drawing with `focusRing`, and the aria attributes the game set with `summary` and the scope labels.
5. In tests, replace synthetic clicks at computed coordinates with `activateControl(game, id)`, or with `listControls(game)` bounds and `logicalToScreen` in a browser test.

**Deleting adapters around the kit.** A game that wrapped the kit in systems of its own can drop them:

| Adapter | Replace with |
| --- | --- |
| A game system that reads every key in order and drives the kit, so its own keys and the kit's interleave | `ui({ actions, onAction })` |
| A system after the kit that times taps on a gameplay button, or re-reads presses the kit consumed | `control(node, { activateOn: "press", passThrough: true })` |
| Arrow handling that stops at the ends or works from no focus, built on `listControls` | `ui({ arrows: "linear" })`, and `moveFocus(ctx, delta)` for other keys |
| Clearing `UiFocus` on every pointer press | `ui({ tapFocus: "clear" })` |
| Clearing focus when a sheet is swapped for another with the same control ids | Nothing: focus stays with its scope. `modalScope(node, { focus })` picks the first focus |
| Writing the canvas's `aria-*` again after `Update`, or living with a frame-late ring | Nothing: `fenrir.ui.postUpdate` and `fenrir.ui.postInit` do it; `syncUi(ctx)` for a frame the game renders itself |
| `keys: { activate: [..., "NumpadEnter"] }` | Nothing: NumpadEnter is a default |
| A `summary` that reads the canvas's own label to return it | Return `undefined` |
| Clearing `UiFocus` whenever the game's sheet changes, so focus on a blocked HUD control does not survive a same-frame open and close | Nothing: the kit clears focus on a blocked control after each activation, `onClose` and `onAction` |
| A game `onDown(Tab)` that claims the keydown while a focus key is waiting for the frame | Nothing: Tab stays on the canvas while a press the kit reads is waiting |
| Arrows off, read as the game's `actions`, `moveFocus(ctx, ±1)`, then clearing `UiFocus` when focus did not move | `ui({ arrows: "clear" })` |
| Clearing `UiFocus` while `!input.focused` | `ui({ blurFocus: "clear" })` |
| A "tap requested" flag from a gameplay button's `onActivate` to the gameplay system, because the kit consumed its Enter | `control(node, { passThrough: true })`: gameplay sees the activate key as its own press |

```ts
import { defineAction } from "fenrir-ts";
import { pixi2d } from "fenrir-ts/2d";
import { control, ui } from "fenrir-ts/ui";
import { Graphics } from "pixi.js";

const OpenBag = defineAction("myGame.openBag", ["KeyB", "Enter"]);
const pixi = pixi2d({ design: { width: 390, minHeight: 520 } });
declare const bag: { open: boolean; draw(): void };

const kit = ui({
  pixi,
  arrows: "linear",
  tapFocus: "clear",
  actions: [OpenBag],
  // Called in typed order with the kit's keys: an Escape after this in the same frame closes the bag.
  onAction: (_ctx, action) => {
    if (action !== OpenBag || bag.open) return false;
    bag.open = true;
    bag.draw(); // a modalScope with its controls
    return true;
  },
});

// A labelled, focusable gameplay button whose taps gameplay also reads, activated on the press.
const cast = control(new Graphics().circle(0, 0, 40).fill(0x2266aa), { id: "myGame.cast", label: "Cast", activateOn: "press", passThrough: true });
```
