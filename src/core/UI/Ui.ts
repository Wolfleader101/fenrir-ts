import { Graphics, type Container } from "pixi.js";
import { defineEvent } from "../EventQueue";
import type { Game, Plugin } from "../Game";
import type { ActionType, InputBinding } from "../Input/Action";
import type { InputImpl, InputPointer } from "../Input/Input";
import type { Pixi2DPlugin } from "../Renderer2D/pixi2d";
import { Viewport } from "../Renderer2D/Viewport";
import { defineResource, peekResource, type Resources } from "../Resource";
import { Schedule } from "../Schedule";
import type { SystemCtx } from "../SystemCtx";
import { describeUi } from "./Access";

/** A hit area in the node's own units: a rectangle, or a circle for round buttons. Pixi's `Rectangle` and `Circle` fit. */
export type HitArea =
  | { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
  | { readonly x: number; readonly y: number; readonly radius: number };

/** How a control was activated: a pointer tap, a key on the focused control, or `activateControl`. */
export type Activation = "pointer" | "key" | "call";

/** What `control(node, options)` takes. `id` is required and must be unique among live controls. */
export interface ControlOptions {
  /** Names the control: focus, `ControlActivated`, `activateControl` and tests use it. Unique among live controls. */
  readonly id: string;
  /** What the control does, for people: the canvas's `aria-description` reads `Focused: <label>`. */
  readonly label: string;
  /** Runs when the control activates, inside `fenrir.ui.preUpdate` (or `activateControl`), before `ControlActivated` is sent. */
  readonly onActivate?: (ctx: SystemCtx, via: Activation) => void;
  /** Still takes focus and taps (so the press does not fall through to the game) but never activates. */
  readonly disabled?: boolean;
  /** Overrides the hit area, in the node's own units. Defaults to the node's local bounds. */
  readonly hitArea?: HitArea;
  /** Focus order: lower first, ties in display order. Defaults to 0. */
  readonly order?: number;
  /**
   * When a pointer activates the control. `"release"` (the default): a press and a release over
   * it, in the frame that reports the release. `"press"`: in the frame of the press, for a button
   * that times a tap; sliding off or cancelling then changes nothing. Keys always act on the press.
   */
  readonly activateOn?: "press" | "release";
  /**
   * Lets a pointer press on the control through to the game: the kit does not consume it, so
   * gameplay systems still see `pressed`, even inside a modal scope. The control still takes
   * focus and taps and activates as `activateOn` says. The `activate` keys on the focused control
   * are left unconsumed too, so gameplay sees Enter or Space as its own press. Either way the
   * press is the kit's: it does not reach `onAction`.
   */
  readonly passThrough?: boolean;
}

/** What `modalScope(node, options)` takes. While a scope is live, only controls inside it take input. */
export interface ModalScopeOptions {
  /** The canvas's `aria-label` while this scope is on top, such as `"Shop"`. */
  readonly label: string;
  /** Called on Escape (the `close` keys) while this scope is on top. The game closes it: hide or destroy the node. */
  readonly onClose?: (ctx: SystemCtx) => void;
  /**
   * The id of a control in this scope that takes focus each time the scope comes on top. The
   * ring shows if it showed before. Without it, focus from another scope is cleared.
   */
  readonly focus?: string;
}

/** An axis-aligned box in logical units: design units with `pixi2d({ design })`. */
export interface ControlBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Where a scroll view is: how far it has scrolled and how far it can. */
export interface ScrollInfo {
  readonly id: string;
  /** How far the content has moved up, in the units of the content's parent: 0 at the top, `max` at the bottom. */
  readonly offset: number;
  /** The largest offset: the content's height less the window's, or 0 when the content fits. */
  readonly max: number;
}

/** What `scrollView(content, options)` takes. `id`, `label` and `window` are required. */
export interface ScrollViewOptions {
  /** Names the view: its offset is kept under this id across redraws. Unique among live controls and views. */
  readonly id: string;
  /** What the list is, for people: read as `Focused: <label>` while the view has focus, which it takes only while it holds no controls. */
  readonly label: string;
  /** The box the content shows through, in the units of the content's parent. The kit clips the content to it and sets the content's `y`. */
  readonly window: ControlBounds;
  /**
   * The content's height in its own units. Defaults to the lowest bottom edge among its
   * children. Give it when the game draws only the rows near the window.
   */
  readonly contentHeight?: number;
  /** The offset a view opens at: used when no view with this id was live in the frame before. Clamped into range. Default 0. */
  readonly start?: number;
  /**
   * Called when the view first becomes live and each time its offset or `max` changes: draw a
   * thumb, or mark the rows to redraw. Runs inside the kit's systems or the call that moved it.
   */
  readonly onScroll?: (ctx: SystemCtx, scroll: ScrollInfo) => void;
}

/** What `panel(node, options)` takes. */
export interface PanelOptions {
  /** Overrides the area that takes the pointer, in the node's own units. Defaults to the node's local bounds. */
  readonly hitArea?: HitArea;
}

/** One live control, as `listControls(game)` and `inspect(game)` report it. */
export interface ControlInfo {
  readonly id: string;
  readonly label: string;
  readonly disabled: boolean;
  /** `UiFocus.id` is this control. */
  readonly focused: boolean;
  /** Outside the top modal scope: takes no taps, focus or `activateControl`. */
  readonly blocked: boolean;
  /** The hit area's box in logical units, computed from the nodes' transforms, so correct in a test game that never renders: turn it into a click with `logicalToScreen`. */
  readonly bounds: ControlBounds;
}

/** Draws the focus ring into `ring`, which the kit has cleared, around `bounds` (logical units). */
export type FocusRingDrawer = (ring: Graphics, bounds: ControlBounds, control: ControlInfo) => void;

/** The keys the kit reads, as `KeyboardEvent.code` values. An empty list turns a key off. */
export interface UiKeys {
  /** Next control; with Shift the previous one. Leaves the canvas past either end. Default `["Tab"]`. */
  readonly tab?: readonly InputBinding[];
  /** Next control, as `arrows` says. Default `["ArrowDown", "ArrowRight"]`. */
  readonly next?: readonly InputBinding[];
  /** Previous control, as `arrows` says. Default `["ArrowUp", "ArrowLeft"]`. */
  readonly previous?: readonly InputBinding[];
  /** Activates the focused control. Default `["Enter", "NumpadEnter", "Space"]`. Left to the game while nothing is focused. */
  readonly activate?: readonly InputBinding[];
  /** Calls the top modal scope's `onClose`. Default `["Escape"]`. Left to the game while no scope is open. */
  readonly close?: readonly InputBinding[];
  /** Scrolls the focused scroll view up a step, while it holds no controls. Default `["ArrowUp"]`. Acts before `previous`. */
  readonly scrollUp?: readonly InputBinding[];
  /** Scrolls the focused scroll view down a step, while it holds no controls. Default `["ArrowDown"]`. Acts before `next`. */
  readonly scrollDown?: readonly InputBinding[];
  /** Scrolls the view focus is in up by most of its window. Default `["PageUp"]`. Left to the game while focus is in no view. */
  readonly pageUp?: readonly InputBinding[];
  /** Scrolls the view focus is in down by most of its window. Default `["PageDown"]`. */
  readonly pageDown?: readonly InputBinding[];
  /** Scrolls the view focus is in to its top. Default `["Home"]`. */
  readonly home?: readonly InputBinding[];
  /** Scrolls the view focus is in to its bottom. Default `["End"]`. */
  readonly end?: readonly InputBinding[];
}

/** What `game` or `ctx` the kit's functions take: anything with the game's `resources`. */
export interface UiCtx {
  readonly resources: Resources;
}

/** What the `ui()` plugin takes: `pixi` (the `pixi2d()` plugin) in a game, or `root` in a test game, then keys, arrows and focus behaviour. */
export interface UiOptions {
  /** The `pixi2d()` plugin, listed before `ui` in `plugins`. Controls live under its `root` and `backdrop`, or in the `layers` listed. */
  readonly pixi?: Pixi2DPlugin;
  /**
   * Instead of `pixi`: the container controls live under, whose local units are the logical
   * units `ctx.input.pointer` reports. For a test game, which has no renderer.
   */
  readonly root?: Container;
  /**
   * With `pixi`: the `pixi2d({ layers })` names the kit looks for controls and scopes in, plus
   * `"fenrir.backdrop"` for `renderer.backdrop`. Without it the kit walks `backdrop` and all of
   * `root` each frame, every visible node in every layer, game sprites included; list only the
   * layers that hold controls, such as `["hud", "menus"]`, so the walk costs what the UI does.
   * Controls in an unlisted layer or added straight to `root` are then not live, with no warning.
   * Hit testing and bounds stay in `root`'s logical units. An unknown name throws at install.
   */
  readonly layers?: readonly string[];
  readonly keys?: UiKeys;
  /**
   * How the `next` and `previous` keys move focus. `"wrap"` (the default): round from the last
   * control to the first, only while a control has focus or a modal scope is open. `"linear"`:
   * stop at the first and last control, and from no focus go to the first (`next`) or last
   * (`previous`); the keys are the kit's whenever a control is live. `"clear"`: as `"linear"`,
   * but past the first or last control focus goes to none, staying on the canvas, so the next
   * key starts again from no focus.
   */
  readonly arrows?: "wrap" | "linear" | "clear";
  /**
   * What a pointer press does to focus. `"focus"` (the default): a press on a control focuses it
   * with no ring, and a press elsewhere keeps focus. `"clear"`: every press clears focus, so
   * Enter after a tap is the game's again.
   */
  readonly tapFocus?: "focus" | "clear";
  /**
   * What the canvas losing keyboard focus does to focus. `"keep"` (the default): focus stays and
   * the ring is hidden, so returning to the canvas resumes on the same control. `"clear"`: focus
   * is cleared in every frame that starts with the canvas blurred, so it starts again from none.
   */
  readonly blurFocus?: "keep" | "clear";
  /** Replaces the default ring, or `false` for none. */
  readonly focusRing?: FocusRingDrawer | false;
  /**
   * How far, in logical units, a press on a scroll view moves up or down before it is a drag,
   * which scrolls and activates nothing. A press that moves less is a tap. Default 8.
   */
  readonly dragThreshold?: number;
  /**
   * No momentum: a dragged scroll view stops where the pointer leaves it. A function is called
   * at each release. Defaults to the player's `prefers-reduced-motion` setting, read at each
   * release, and to false where there is no `matchMedia`, as in a test game.
   */
  readonly reducedMotion?: boolean | ((ctx: SystemCtx) => boolean);
  /**
   * The canvas's `aria-label` while no modal scope is open. A function is called each frame and
   * may return nothing to leave the canvas's own label. Without it the canvas keeps its own.
   */
  readonly summary?: string | ((ctx: SystemCtx) => string | null | undefined);
  /** The canvas's `aria-description` while controls exist and none has focus. */
  readonly hint?: string;
  /**
   * The game's own actions, read in the kit's ordered pass: each press goes to `onAction` in the
   * order it was typed among the kit's keys and pointer presses, so a key that opens a sheet and
   * an Escape after it in the same frame act in that order. Needs `onAction`.
   */
  readonly actions?: readonly ActionType[];
  /**
   * Called inside `fenrir.ui.preUpdate` for each press of one of `actions` that the kit did not
   * act on itself (a key the kit uses acts first, under its own rules, and a pointer press on a
   * control is the kit's even when `passThrough` leaves it unconsumed). The kit reads the display
   * tree again after it returns, so controls and scopes drawn here are live for the next key.
   * Return `true` to consume the press: later systems do not see it.
   */
  readonly onAction?: (ctx: SystemCtx, action: ActionType) => boolean | void;
}

/**
 * The focused control. Set `id` to move focus. It is cleared whenever the kit reads the display
 * tree and that control is not live or a modal scope blocks it: at the start and end of its pass,
 * after each activation, `onClose` and `onAction`, and in `syncUi`.
 */
export interface UiFocus {
  id: string | null;
  /** Show the ring: true after a key moves focus, false after a tap. The ring also needs the canvas focused. */
  visible: boolean;
}

/** The focused control, `fenrir.UiFocus`. Readable and settable from systems and tests. */
export const UiFocus = defineResource<UiFocus>("fenrir.UiFocus", () => ({ id: null, visible: false }));

/** Sent each time a control activates, after its `onActivate`. */
export const ControlActivated = defineEvent<{ readonly id: string; readonly via: Activation }>("fenrir.ui.activated");

// Options live with the node, so a control goes when its node is collected: no registry to leak.
const controls = new WeakMap<Container, ControlOptions>();
const scopes = new WeakMap<Container, ModalScopeOptions>();
const scrolls = new WeakMap<Container, ScrollViewOptions>();
const panels = new WeakMap<Container, PanelOptions>();

/**
 * Makes `node`, which the game drew, a control: tappable and focusable while it is in the scene,
 * visible and renderable, and gone once it is destroyed. Calling it again replaces the options.
 * Returns `node`.
 */
export function control<T extends Container>(node: T, options: ControlOptions): T {
  if (!options || typeof options.id !== "string" || !options.id || typeof options.label !== "string") {
    throw new TypeError("control needs { id, label }: a non-empty id and a label.");
  }
  controls.set(node, options);
  return node;
}

/**
 * Makes `node` a modal scope: while it is live, only controls inside it take taps and focus,
 * every tap is kept from the game, and the `close` keys call `onClose`. Scopes nest: the one
 * shown last is on top. It ends when the node is hidden, removed or destroyed. Focus does not
 * carry from one scope to another, even to a control with the same id. Returns `node`.
 */
export function modalScope<T extends Container>(node: T, options: ModalScopeOptions): T {
  if (!options || typeof options.label !== "string") throw new TypeError("modalScope needs { label }.");
  scopes.set(node, options);
  return node;
}

/**
 * The page of `rows` that holds `capacity` rows per page. `page` is clamped into range, so a
 * list that shrank shows its last page; an empty list has one empty page.
 */
export function paginate<T>(rows: readonly T[], capacity: number, page: number): { rows: T[]; page: number; pages: number } {
  if (!(Number.isInteger(capacity) && capacity > 0)) throw new RangeError(`paginate: capacity ${capacity} is not a positive integer.`);
  const pages = Math.max(1, Math.ceil(rows.length / capacity));
  const at = Math.min(pages - 1, Math.max(0, Math.floor(page) || 0));
  return { rows: rows.slice(at * capacity, at * capacity + capacity), page: at, pages };
}

/**
 * Makes `content`, a container of rows the game drew, scroll up and down inside `window`: the
 * kit clips it to the window with a mask it adds beside it, sets its `y`, and moves it with a
 * drag (with momentum, stopping at each end), the wheel and the keys. Controls inside still
 * activate on a tap; a press that moves past `dragThreshold` scrolls instead. The offset is
 * kept under `id`, so clearing and redrawing the content, or replacing the container, does not
 * move the list. Calling it again replaces the options. A view inside another is ignored.
 * Returns `content`.
 */
export function scrollView<T extends Container>(content: T, options: ScrollViewOptions): T {
  const box = options?.window;
  if (!options || typeof options.id !== "string" || !options.id || typeof options.label !== "string" || !box || !(box.height > 0 && box.width > 0)) {
    throw new TypeError("scrollView needs { id, label, window }: a non-empty id, a label and a window with a width and a height.");
  }
  scrolls.set(content, options);
  return content;
}

/**
 * Makes `node`, drawn over other things, take the pointer: a press or the wheel on it does not
 * reach the controls and scroll views drawn below it, and the press is kept from the game.
 * Controls inside it, or drawn after it, still work. For a bar pinned over a list, or any
 * overlay that is not modal. Returns `node`.
 */
export function panel<T extends Container>(node: T, options: PanelOptions = {}): T {
  panels.set(node, options);
  return node;
}

/** Internal. A live scroll view's state, kept under its id while a view with that id is live. */
interface View {
  o: ScrollViewOptions;
  n: Container;
  /** The offset, and the largest it can be. */
  y: number;
  max: number;
  /** Offset units a second: momentum, or the drag's speed while the pointer is down. */
  v: number;
  /** The mask beside `n`, and the window it was drawn for. */
  m?: Graphics;
  key: string;
  /** Live controls inside. With none the view itself takes focus. */
  count: number;
  /** The walk that last saw it. */
  seen: number;
  /** The offset and max `onScroll` was last told. */
  told: string;
}

/** Something live that takes the pointer, with the modal scopes it is inside: a control (`c`), a scroll view (`c` and `v`) or a panel (`a`). `w`: the view it is inside. */
type Hit = { readonly n: Container; readonly s: readonly Container[]; readonly c?: ControlOptions; readonly v?: View; readonly w?: View; readonly a?: HitArea };
/** A live control, or a scroll view as a focus stop. */
type Live = Hit & { readonly c: ControlOptions };

/** Arrow step, in offset units; how fast momentum dies (1/s); the speeds (units/s) a release needs to coast and coasting stops at. */
const STEP = 40;
const FRICTION = 4;
const COAST = 60;
const REST = 40;
/** A press on a view coasting faster than this (units/s) only stops it; slower, it is a tap as well. */
const FAST = 200;
const SCROLL_KEYS = { scrollUp: "ArrowUp", scrollDown: "ArrowDown", pageUp: "PageUp", pageDown: "PageDown", home: "Home", end: "End" } as const;

/** Internal. What the kit's functions and `inspect` reach in a game's kit. */
interface UiApi {
  list(): ControlInfo[];
  call(id: string): boolean;
  move(delta: number, wrap: boolean): string | null;
  scroll(id: string, offset?: number): ScrollInfo | undefined;
  wheel(y: number): boolean;
  sync(): void;
  toJSON(): unknown;
}

/** Internal. `fenrir.UiControls`: shown by `inspect(game)` as `{ modal, controls, scrollViews }`, as of the latest frame. */
const UiControls = defineResource<UiApi>("fenrir.UiControls");

function api(game: UiCtx): UiApi {
  const kit = peekResource(game.resources, UiControls);
  if (!kit) throw new Error("This game has no ui() plugin.");
  return kit;
}

/**
 * Activates the live, unblocked control `id` as a tap would, with `via: "call"`, while the game
 * runs. Returns false, activating nothing, when no such control is live or it is disabled.
 */
export function activateControl(game: UiCtx, id: string): boolean {
  return api(game).call(id);
}

/** The live controls now, unblocked ones first in focus order, then those a modal scope blocks. */
export function listControls(game: UiCtx): ControlInfo[] {
  return api(game).list();
}

/**
 * Moves focus `delta` places in focus order among the live, unblocked controls, and shows the
 * ring, as an arrow key does. From no focus, `1` goes to the first control and `-1` to the
 * last. Stops at the ends, or wraps round with `wrap`. Takes `game` or a system's `ctx`; returns
 * the focused id, `null` when no control is live.
 */
export function moveFocus(game: UiCtx, delta: number, wrap = false): string | null {
  return api(game).move(delta, wrap);
}

/**
 * Where the live scroll view `id` is: `{ id, offset, max }`, with the content measured now, so
 * right after drawing it. `undefined` when no such view is live. Takes `game` or a system's `ctx`.
 */
export function scrollInfo(game: UiCtx, id: string): ScrollInfo | undefined {
  return api(game).scroll(id);
}

/**
 * Scrolls the live scroll view `id` to `offset`, clamped into range, with no animation, and
 * stops its momentum. Returns false when no such view is live. Takes `game` or a system's `ctx`.
 */
export function scrollTo(game: UiCtx, id: string, offset: number): boolean {
  return !!api(game).scroll(id, offset);
}

/**
 * Turns the mouse wheel by `y` CSS pixels (positive scrolls down) where the pointer is, as a
 * `wheel` event on the canvas does: for a test game, which has no canvas. The scroll view under
 * the pointer moves in the next frame. Returns whether one was there, which is when the kit
 * keeps the page from scrolling.
 */
export function turnWheel(game: UiCtx, y: number): boolean {
  return api(game).wheel(y);
}

/**
 * Brings the ring, the cursor and the canvas's `aria-label` and `aria-description` up to date
 * now. The kit does this after `Update` each frame (`fenrir.ui.postUpdate`) and before the game's
 * `PostInit` systems (`fenrir.ui.postInit`); call it after drawing controls in a later system and
 * before rendering, such as in a `PostInit` system that renders the first frame. While the game runs.
 */
export function syncUi(game: UiCtx): void {
  api(game).sync();
}

const keyAction = (name: string, keys: readonly InputBinding[]): ActionType | undefined =>
  keys.length ? { name: `fenrir.ui.${name}`, bindings: keys } : undefined;

const defaultRing: FocusRingDrawer = (ring, { x, y, width, height }) => {
  ring.roundRect(x - 4, y - 4, width + 8, height + 8, 6).stroke({ width: 3, color: 0xffd166 });
};

/** In a hit area, given in the node's units. */
const inside = (a: HitArea, x: number, y: number): boolean =>
  "radius" in a ? (x - a.x) ** 2 + (y - a.y) ** 2 <= a.radius ** 2 : x >= a.x && y >= a.y && x <= a.x + a.width && y <= a.y + a.height;

/** Rounded to a thousandth of a unit, so a box drawn at 20 reads 20, not 20.00000000000003. */
const round = (v: number): number => Math.round(v * 1000) / 1000;

/** How `move` treats the ends of the focus order: Tab leaves past them, arrows wrap or stop. */
const LEAVE = 0;
const WRAP = 1;
const STOP = 2;

/**
 * The controls kit as a plugin: list it after `pixi2d` and pass that plugin, `ui({ pixi })`.
 * Registers `fenrir.ui.init` (Init: the ring and the canvas's saved attributes),
 * `fenrir.ui.preUpdate` (PreUpdate, before the game's own: keys, pointer presses and the game's
 * `actions` in the order they arrived), and `fenrir.ui.postInit` and `fenrir.ui.postUpdate`
 * (before the game's PostInit systems, and after Update before the renderer: the ring, cursor and
 * accessibility output, so they match the frame that is drawn). A game system that must see a
 * press before the kit runs passes `{ before: "fenrir.ui.preUpdate" }`.
 */
export function ui(options: UiOptions = {}): Plugin {
  const {
    pixi,
    root,
    layers,
    keys = {},
    arrows = "wrap",
    tapFocus = "focus",
    blurFocus = "keep",
    focusRing = defaultRing,
    dragThreshold = 8,
    reducedMotion,
    summary,
    hint = "Press Tab to move between the controls.",
    actions: gameActions = [],
    onAction,
  } = options;
  if (gameActions.length && !onAction) throw new TypeError("ui: actions need onAction, which the kit calls for each press of one.");
  return {
    name: "fenrir.ui",
    install(game: Game): void {
      let renderer: Pixi2DPlugin["renderer"] | undefined;
      try {
        renderer = pixi?.renderer;
      } catch {
        // Not installed yet: reported below.
      }
      if (!renderer && !root) {
        throw new Error("ui needs the 2D renderer: list pixi2d() before ui() in plugins and pass it, ui({ pixi }). A test game passes ui({ root }).");
      }
      const space = renderer?.root ?? root!;
      let roots = renderer ? [renderer.backdrop, renderer.root] : [root!];
      if (renderer && layers) {
        const walked = new Set(layers.map((name) => renderer.layer(name)));
        roots = [renderer.backdrop, ...renderer.root.children].filter((node) => walked.has(node)); // display order
      }
      const canvas = renderer ? game.canvas : undefined;
      const input = game.input as InputImpl;
      const { resources } = game;
      const focus = (): UiFocus => resources.get(UiFocus);

      /** Live controls in display order, duplicates dropped. */
      let live: Live[] = [];
      /** Everything live that takes the pointer, in display order: controls, scroll views and panels. */
      let hits: Hit[] = [];
      /** Live controls inside the top scope, and scroll views there that hold none, in focus order. */
      let order: Live[] = [];
      /** Scroll views by id, each kept while `sync` finds a view with its id live. */
      const views = new Map<string, View>();
      let walk = 0;
      /** The view the press in progress may drag, the pointer's y in its parent's units when last seen, and whether it has become a drag. */
      let grab: View | undefined;
      let grabY = 0;
      let dragging = false;
      /** The focused id last scrolled into its window. */
      let shown: string | null = null;
      /** How far the wheel turned over a view since the last frame, in CSS pixels. */
      let wheeled = 0;
      /** Where each pointer press since the last frame went down: the frame's pointer may have moved on by the time it is read. */
      let downs: { readonly x: number; readonly y: number }[] = [];
      let top: Container | undefined;
      /** The top scope the last walk saw, to notice when another comes on top. */
      let lastTop: Container | undefined;
      /** When each live scope was first seen live: the latest is on top. */
      let stamps = new Map<Container, number>();
      let seq = 0;
      const warned = new Set<string>();
      /** The focused id the last walk left, and the innermost scope (null: none) its control was in; undefined: not found since it changed. */
      let lastId: string | null = null;
      let owner: Container | null | undefined;
      /** A pointer press is in progress, on the control `pressed` (null: on nothing). */
      let pressing = false;
      let pressed: string | null = null;
      /** The frame the press started in, and the pointer as of the previous frame. */
      let pressFrame = 0;
      let frame = 0;
      let at: InputPointer | undefined;
      /** Directions of the Tab presses since the last frame, as each keydown decided them. */
      let tabs: number[] = [];
      /** A press the pass reads, other than Tab, went down since the last frame: it may move focus or redraw first. */
      let waiting = false;
      let run: SystemCtx | undefined;

      const blocked = (l: Hit): boolean => !!top && !l.s.includes(top);
      const find = (id: string | null): Live | undefined => order.find((l) => l.c.id === id);

      /** Moves a view to offset `y`, clamped, and tells the game if that changed anything. */
      const put = (v: View, y: number): void => {
        v.y = Math.max(0, Math.min(v.max, y || 0));
        if (!v.n.destroyed) v.n.y = v.o.window.y - v.y;
        const told = `${v.y}/${v.max}`;
        if (told === v.told || !run) return;
        v.told = told;
        v.o.onScroll?.(run, { id: v.o.id, offset: v.y, max: v.max });
      };
      /** Stops a view on a whole unit, so what it shows is not left blurred between two. */
      const rest = (v: View): void => ((v.v = 0), put(v, Math.round(v.y)));
      const unmask = (v: View): void => {
        if (v.m && !v.m.destroyed) v.m.destroy();
        v.m = undefined;
      };
      /** A point's y in the units of a view's window. */
      const windowY = (v: View, p: { readonly x: number; readonly y: number }): number => (v.n.parent ?? v.n).toLocal(p, space).y;

      /** Walks the display tree for live controls and scopes, and keeps focus from moving between scopes. */
      const refresh = (): void => {
        const ids = new Set<string>();
        const open = new Map<Container, number>();
        live = [];
        hits = [];
        walk++;
        const visit = (node: Container, within: readonly Container[], w?: View): void => {
          if (!node.visible || !node.renderable || node.destroyed) return;
          if (scopes.has(node)) {
            within = [...within, node];
            open.set(node, stamps.get(node) ?? ++seq);
          }
          // Before the node's own control, so a panel that is a control does not cover itself.
          const p = panels.get(node);
          if (p) hits.push({ n: node, s: within, a: p.hitArea });
          const o = w ? undefined : scrolls.get(node);
          const c = o ?? controls.get(node);
          if (c && !ids.has(c.id)) {
            ids.add(c.id);
            if (o) {
              let v = views.get(o.id);
              if (!v) views.set(o.id, (v = { o, n: node, y: o.start ?? 0, max: 0, v: 0, key: "", count: 0, seen: 0, told: "" }));
              if (v.n !== node) unmask(v); // redrawn as another container: its mask went with the old one
              Object.assign(v, { o, n: node, count: 0, seen: walk });
              // The children's bottom edge: the container's own bounds stop at its mask.
              let h = o.contentHeight ?? 0;
              if (o.contentHeight === undefined) {
                for (const child of node.children) {
                  if (!child.visible || !child.measurable) continue;
                  const b = child.getLocalBounds();
                  h = Math.max(h, child.y + (b.y + b.height) * child.scale.y);
                }
              }
              v.max = Math.max(0, h * node.scale.y - o.window.height);
              // Not clamped here: content cleared now and redrawn later in the frame keeps its place.
              node.y = o.window.y - v.y;
              hits.push({ n: node, c, s: within, v });
              w = v;
            } else {
              const l = { n: node, c, s: within, w };
              live.push(l);
              hits.push(l);
              if (w) w.count++;
            }
          } else if (c && !warned.has(c.id)) {
            warned.add(c.id);
            game.logger.warn(`ui: duplicate control id "${c.id}": the later one is ignored.`);
          }
          for (const child of node.children) visit(child, within, w);
        };
        for (const node of roots) visit(node, []);
        let best = 0;
        top = undefined;
        for (const [node, stamp] of open) if (stamp > best) (best = stamp), (top = node);
        stamps = open;
        order = (hits.filter((l) => l.c && !l.v?.count && !blocked(l)) as Live[]).sort((a, b) => (a.c.order ?? 0) - (b.c.order ?? 0));

        const f = focus();
        if (f.id !== lastId) owner = undefined; // the game or the kit moved focus: take it where it lands
        if (top !== lastTop) {
          lastTop = top;
          const want = top && scopes.get(top)!.focus;
          if (want && find(want)) (f.id = want), (owner = undefined);
        }
        const l = find(f.id);
        if (l) {
          const s = l.s.at(-1) ?? null;
          if (owner === undefined) owner = s;
          // The same id in another scope is another control: focus stays with the scope it was in.
          else if (s !== owner) (f.id = null), (owner = undefined);
        } else f.id = null; // not live, or blocked by a scope that opened since focus was set
        lastId = f.id;
      };

      /** The area that takes the pointer and the node whose units it is in: a view's is its window. */
      const area = (l: Hit): [HitArea, Container] => (l.v ? [l.v.o.window, l.n.parent ?? l.n] : [l.c?.hitArea ?? l.a ?? l.n.getLocalBounds(), l.n]);

      /** The topmost unblocked thing under a point in logical units: a control, a scroll view's window or a panel. A control in a view is there only inside the window. */
      const topAt = (p: { readonly x: number; readonly y: number }): Hit | undefined => {
        for (let i = hits.length - 1; i >= 0; i--) {
          const l = hits[i]!;
          if (blocked(l)) continue;
          const [a, from] = area(l);
          const { x, y } = from.toLocal(p, space);
          if (!inside(a, x, y)) continue;
          if (!l.w) return l;
          const q = (l.w.n.parent ?? l.w.n).toLocal(p, space);
          if (inside(l.w.o.window, q.x, q.y)) return l;
        }
        return undefined;
      };

      /** The control under a point, unless a view's window or a panel is over it there. */
      const hitAt = (p: { readonly x: number; readonly y: number }): Live | undefined => {
        const l = topAt(p);
        return l?.c && !l.v ? (l as Live) : undefined;
      };

      /** The view under a point: its window, or a control inside it. */
      const viewAt = (p: { readonly x: number; readonly y: number }): View | undefined => {
        const l = topAt(p);
        return l?.v ?? l?.w;
      };

      /** Where moving `d` places goes: an index into `order`, out of range past either end. From no focus, 1 is the first. */
      const target = (d: number): number => {
        const i = order.findIndex((l) => l.c.id === focus().id);
        return i < 0 ? (d > 0 ? d - 1 : order.length + d) : i + d;
      };

      const move = (d: number, ends: number): void => {
        const n = order.length;
        let j = target(d);
        if (ends === WRAP) j = ((j % n) + n) % n;
        else if (ends === STOP) j = Math.max(0, Math.min(n - 1, j));
        Object.assign(focus(), { id: order[j]?.c.id ?? null, visible: true });
      };

      const activate = (l: Live, via: Activation): boolean => {
        if (!run) throw new Error("ui: the game is not running.");
        if (l.c.disabled || l.v) return false;
        l.c.onActivate?.(run, via);
        run.events.send(ControlActivated, { id: l.c.id, via });
        refresh(); // the handler may have redrawn the controls
        return true;
      };

      const info = (l: Live): ControlInfo => {
        const { id, label, disabled = false } = l.c;
        const [a, from] = area(l);
        const r = "radius" in a ? { x: a.x - a.radius, y: a.y - a.radius, width: 2 * a.radius, height: 2 * a.radius } : a;
        const xs: number[] = [];
        const ys: number[] = [];
        for (const [x, y] of [[r.x, r.y], [r.x + r.width, r.y], [r.x, r.y + r.height], [r.x + r.width, r.y + r.height]]) {
          const p = space.toLocal({ x: x!, y: y! }, from);
          xs.push(p.x);
          ys.push(p.y);
        }
        const x = Math.min(...xs);
        const y = Math.min(...ys);
        const bounds = { x: round(x), y: round(y), width: round(Math.max(...xs) - x), height: round(Math.max(...ys) - y) };
        return { id, label, disabled, focused: id === peekResource(resources, UiFocus)?.id, blocked: blocked(l), bounds };
      };

      const list = (): ControlInfo[] => [...order, ...live.filter(blocked)].filter((l) => !l.n.destroyed && !l.v).map(info);
      const scrollInfo = (v: View): ScrollInfo => ({ id: v.o.id, offset: Math.max(0, Math.min(v.max, v.y)), max: v.max });

      /** Scrolls a control that has just taken focus into its view's window. A tap leaves the list where the finger found it. */
      const reveal = (): void => {
        const { id } = focus();
        if (id === shown) return;
        shown = id;
        const l = find(id);
        const v = l?.w;
        if (!l || !v) return;
        const { y, height } = info(l).bounds;
        const { window } = v.o;
        const under = window.y - windowY(v, { x: 0, y });
        const over = windowY(v, { x: 0, y: y + height }) - window.y - window.height;
        if (under > 0 || over > 0) (v.v = 0), put(v, under > 0 ? v.y - under : v.y + over);
      };

      /** The press in progress ends: it activates its control if the pointer lifted over it at `p`. A drag coasts on instead. */
      const release = (p: InputPointer | undefined): void => {
        const hit = pressed !== null && p ? hitAt(p) : undefined;
        pressing = false;
        if (grab && dragging) {
          const still = typeof reducedMotion === "function" ? reducedMotion(run!) : reducedMotion ?? (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches);
          if (!p || still || Math.abs(grab.v) < COAST) rest(grab);
        }
        grab = undefined;
        dragging = false;
        if (hit && hit.c.id === pressed) activate(hit, "pointer");
        pressed = null;
      };

      /** The press in progress moved: past the threshold it drags its view, and its control will not activate. */
      const follow = (p: InputPointer, dt: number): void => {
        const v = grab!;
        const y = windowY(v, p);
        if (!dragging && v.max > 0 && Math.abs(y - grabY) > dragThreshold) {
          dragging = true;
          pressed = null;
          grabY += Math.sign(y - grabY) * dragThreshold; // the content starts from where the drag did
        }
        if (!dragging) return;
        const d = grabY - y;
        grabY = y;
        put(v, v.y + d);
        // The speed of the last few frames, so a finger that stops before it lifts leaves the list still.
        if (dt > 0) v.v = (v.v + d / dt) / 2;
      };

      /** A pointer press. Returns whether the kit took it: it hit a control or a scope is open. */
      const press = (pointer: InputPointer): boolean => {
        // A press while one is in progress: the pointer lifted between frames, where it was last seen.
        if (pressing) release(pressFrame === frame ? pointer : at);
        pressing = true;
        pressFrame = frame;
        // Where it went down, so a flick that begins on a panel over a list is the panel's, however fast it leaves.
        const down = downs.shift() ?? pointer;
        const over = topAt(down);
        const hit = over?.c && !over.v ? (over as Live) : undefined;
        const f = focus();
        grab = over?.v ?? over?.w;
        dragging = false;
        // A press on a list that is coasting fast stops it and is not a tap.
        const coasting = Math.abs(grab?.v ?? 0) > FAST;
        if (grab) (grabY = windowY(grab, down)), rest(grab);
        pressed = hit && !coasting ? hit.c.id : null;
        if (tapFocus === "clear") f.id = null;
        // A view takes focus itself only while it holds no controls.
        else if (hit || (over?.v && !over.v.count)) Object.assign(f, { id: over!.c!.id, visible: false }), (shown = f.id);
        // Inside a view nothing activates on the press: it may be the start of a drag.
        if (hit?.c.activateOn === "press" && !grab) (pressed = null), activate(hit, "pointer");
        if (over ? !hit?.c.passThrough : top) input.consumePointer();
        // A press on a passThrough control is left to gameplay, but it is still the kit's, not onAction's.
        return !!over || !!top;
      };

      const tab = keyAction("tab", keys.tab ?? ["Tab"]);
      const next = keyAction("next", keys.next ?? ["ArrowDown", "ArrowRight"]);
      const previous = keyAction("previous", keys.previous ?? ["ArrowUp", "ArrowLeft"]);
      const activateKey = keyAction("activate", keys.activate ?? ["Enter", "NumpadEnter", "Space"]);
      const close = keyAction("close", keys.close ?? ["Escape"]);
      const tap = keyAction("pointer", ["pointer.primary"])!;
      /** In `SCROLL_KEYS` order; undefined where the game turned one off. */
      const scrollKeys = (Object.keys(SCROLL_KEYS) as (keyof typeof SCROLL_KEYS)[]).map((name) => keyAction(name, keys[name] ?? [SCROLL_KEYS[name]]));
      // The scroll keys before next and previous: an arrow scrolls a focused view before it moves focus.
      const kitKeys = [...scrollKeys, tab, next, previous, activateKey, close].filter((a) => !!a);
      // The pointer and the kit's keys first: for one key bound to both, the kit acts first under its rules.
      const all = [tap, ...kitKeys, ...gameActions];
      /** The view focus is in: the focused view, or the one that holds the focused control. */
      const focusedView = (arrow: boolean): View | undefined => {
        const l = find(focus().id);
        // The arrows scroll only a view with no controls: among controls they move focus, which scrolls.
        return l?.v ?? (arrow ? undefined : l?.w);
      };

      /** One of the kit's keys went down. Returns whether the kit acted on it; it consumes the key unless a passThrough control took it. */
      const key = (action: ActionType, ctx: SystemCtx): boolean => {
        const f = focus();
        const scroll = scrollKeys.indexOf(action);
        if (scroll >= 0) {
          const v = focusedView(scroll < 2);
          if (!v) return false;
          reveal(); // a focus key typed just before it has its say first
          const page = v.o.window.height * 0.9;
          v.v = 0;
          put(v, scroll === 4 ? 0 : scroll === 5 ? v.max : v.y + [-STEP, STEP, -page, page][scroll]!);
          f.visible = true;
        } else if (action === tab) {
          const dir = tabs.shift() ?? 1;
          if (!order.length && f.id === null) return false;
          move(dir, LEAVE);
        } else if (action === next || action === previous) {
          const d = action === next ? 1 : -1;
          if (arrows === "wrap" ? f.id === null && !top : !order.length) return false;
          if (order.length) move(d, arrows === "wrap" ? WRAP : arrows === "linear" ? STOP : LEAVE);
        } else if (action === activateKey) {
          const l = find(f.id);
          if (!l) return false;
          activate(l, "key");
          if (l.c.passThrough) return true; // gameplay sees the key as its own press
        } else {
          const scope = top && scopes.get(top);
          if (!scope) return false;
          scope.onClose?.(ctx);
          refresh();
        }
        ctx.input.consume(action);
        return true;
      };

      let ring: Graphics | undefined;
      let ringKey = "";
      const newRing = (): Graphics => ((ringKey = ""), new Graphics({ label: "fenrir.ui.focusRing", visible: false }));
      let cursor = "";
      const attrs = ["aria-label", "aria-description"];
      let saved: (string | null)[] = [];

      /** The ring, the cursor and the canvas's accessibility output, for the controls as they are now. */
      const sync = (): void => {
        const ctx = run;
        if (!ctx) throw new Error("ui: the game is not running.");
        if (blurFocus === "clear" && !ctx.input.focused) focus().id = null;
        refresh();
        for (const [id, v] of views) {
          const parent = v.n.parent;
          if (v.seen !== walk || !parent) {
            // Not live any more: its offset goes, as focus on a control that is gone does.
            if (!v.n.destroyed) v.n.mask = null;
            unmask(v);
            views.delete(id);
            if (grab === v) grab = undefined;
            continue;
          }
          put(v, v.y); // the content may have shrunk
          const { x, y, width, height } = v.o.window;
          const key = `${x},${y},${width},${height}`;
          // The game may have cleared the container the mask was in.
          if (!v.m || v.m.destroyed) (v.m = new Graphics({ label: "fenrir.ui.scrollMask" })), (v.key = "");
          if (key !== v.key) v.m.clear().rect(x, y, width, height).fill(0), (v.key = key);
          if (v.m.parent !== parent) parent.addChild(v.m);
          if (v.n.mask !== v.m) v.n.mask = v.m;
        }
        reveal();
        const f = focus();
        const focused = find(f.id);

        // The game may have cleared the container the ring was in.
        if (ring?.destroyed) space.addChild((ring = newRing()));
        if (ring) {
          const shown = f.visible && ctx.input.focused ? focused : undefined;
          ring.visible = !!shown;
          if (shown) {
            const box = info(shown);
            const key = JSON.stringify(box);
            if (key !== ringKey) {
              ring.clear();
              (focusRing as FocusRingDrawer)(ring, box.bounds, box);
              ringKey = key;
            }
            if (space.children.at(-1) !== ring) space.addChild(ring);
          }
        }

        if (canvas) {
          const { pointer } = ctx.input;
          const hover = pointer.inside ? hitAt(pointer) : undefined;
          const want = hover && !hover.c.disabled ? "pointer" : cursor;
          if (canvas.style.cursor !== want) canvas.style.cursor = want;
          const out = describeUi(
            order.map((l) => l.c),
            focused?.c,
            (top && scopes.get(top)?.label) ?? (typeof summary === "function" ? summary(ctx) ?? undefined : summary),
            hint,
          );
          set(canvas, attrs[0]!, out.label ?? saved[0]!);
          set(canvas, attrs[1]!, out.description ?? saved[1]!);
        }
      };

      /** The wheel turned over the canvas. Returns whether a view is under the pointer: the kit scrolls it next frame, and the page stays still. */
      const wheel = (y: number): boolean => {
        refresh();
        if (!viewAt(input.pointNow())) return false;
        wheeled += y;
        return true;
      };

      resources.set(UiControls, {
        list: () => (refresh(), list()),
        call: (id) => {
          refresh();
          const l = find(id);
          return !!l && activate(l, "call");
        },
        move: (delta, wrap) => {
          refresh();
          if (delta) move(Math.trunc(delta), wrap ? WRAP : STOP);
          return focus().id;
        },
        scroll: (id, offset) => {
          refresh();
          const v = views.get(id);
          if (v?.seen !== walk) return undefined;
          if (offset !== undefined) (v.v = 0), put(v, offset);
          return scrollInfo(v);
        },
        wheel,
        sync,
        toJSON: () => ({ modal: (top && scopes.get(top)?.label) ?? null, controls: list(), scrollViews: [...views.values()].map(scrollInfo) }),
      });

      // Tab stays on the canvas while it moves to a control, and leaves it past either end.
      if (tab) {
        game.input.onDown(tab, (event) => {
          refresh();
          const back = event && "shiftKey" in event ? event.shiftKey : input.isDown("ShiftLeft") || input.isDown("ShiftRight");
          // Where the Tabs still waiting for the frame leave focus, as an index into `order` (-1: none).
          let i = order.findIndex((l) => l.c.id === focus().id);
          for (const d of tabs) i = i < 0 ? (d > 0 ? 0 : order.length - 1) : i + d >= 0 && i + d < order.length ? i + d : -1;
          // The frame moves focus the way this event decided, even if Shift went down before the canvas had focus.
          if (!(event as KeyboardEvent | undefined)?.repeat) tabs.push(back ? -1 : 1);
          const j = i < 0 ? (back ? order.length - 1 : 0) : i + (back ? -1 : 1);
          // Another press waiting for the frame acts first and may move focus or open a sheet: stay on the canvas.
          return waiting || (j >= 0 && j < order.length);
        });
      }
      // Every other press the pass reads, so a Tab typed after one in the same frame stays on the canvas.
      for (const action of [tap, ...kitKeys, ...gameActions]) {
        if (action === tab) continue;
        const scroll = scrollKeys.indexOf(action);
        // A scroll key the kit will act on is claimed, so Page Down and End do not also scroll the page.
        game.input.onDown(action, () => {
          waiting = true;
          if (action === tap) downs.push(input.pointNow());
          return scroll >= 0 && (refresh(), !!focusedView(scroll < 2));
        });
      }

      game
        .addSystem(Schedule.Init, function init(ctx) {
          run = ctx;
          if (focusRing) space.addChild((ring = newRing()));
          if (canvas) {
            // The engine's input has no wheel, so this is the kit's one listener. Not passive: over a view the page stays still.
            canvas.addEventListener("wheel", (event) => {
              // With Ctrl it is the browser's zoom. Lines and pages become pixels.
              if (!event.ctrlKey && wheel(event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1))) event.preventDefault();
            }, { signal: ctx.signal, passive: false });
            cursor = canvas.style.cursor;
            saved = attrs.map((name) => canvas.getAttribute(name));
          }
          ctx.onCleanup(() => {
            ring?.destroy();
            for (const v of views.values()) {
              if (!v.n.destroyed) v.n.mask = null;
              unmask(v);
            }
            views.clear();
            shown = null;
            dragging = false;
            ring = run = top = lastTop = at = owner = grab = undefined;
            waiting = false;
            if (canvas) {
              canvas.style.cursor = cursor;
              attrs.forEach((name, i) => set(canvas, name, saved[i]!));
            }
            if (resources.has(UiFocus)) focus().id = null;
            live = order = tabs = hits = [];
            downs = [];
            wheeled = 0;
            pressed = lastId = null;
            stamps.clear();
            pressing = false;
          });
        }, { name: "fenrir.ui.init", ...(renderer && { after: "fenrir.pixi.init" }) })
        .addSystem(Schedule.PostInit, () => sync(), { name: "fenrir.ui.postInit" })
        .addSystem(Schedule.PreUpdate, function preUpdate(ctx) {
          const { input } = ctx;
          const { pointer } = input;
          run = ctx;
          frame++;
          waiting = false;
          if (blurFocus === "clear" && !input.focused) focus().id = null;
          const dt = ctx.time.delta;
          const edges = input.edges(all);
          // The press from an earlier frame, where the pointer is now, before anything ends it. Not
          // when a new press arrived: the old one lifted between frames, and the pointer is the new one's.
          if (pressing && grab && !pointer.cancelled && !edges.some((edge) => edge.action === tap && edge.kind === "pressed")) follow(pointer, dt);
          const turned = wheeled;
          wheeled = 0;
          // Nothing arrived: the walk from the end of the last frame stands.
          if (edges.length || (pressing && !pointer.down) || turned) {
            refresh();

            // One pass in arrival order. Edges of one key press are next to each other, the kit's first:
            // once the kit or the game acts on a press, the rest of its edges are skipped.
            let acted = false;
            edges.forEach((edge, i) => {
              const { action, kind, binding } = edge;
              const last = edges[i - 1];
              if (last?.binding !== binding || last.kind !== kind) acted = false;
              if (kind !== "pressed" || acted) return;
              if (action === tap) acted = press(pointer);
              else if (kitKeys.includes(action)) acted = key(action, ctx);
              else {
                acted = onAction!(ctx, action) === true;
                if (acted) input.consume(action);
                refresh(); // the game may have drawn a sheet for the next key
              }
            });
            if (pressing && !pointer.down) release(pointer.cancelled ? undefined : pointer);
            const v = turned ? viewAt(pointer) : undefined;
            // The wheel reports CSS pixels: the same distance on screen whatever the design's scale.
            if (v) (v.v = 0), put(v, v.y + turned / (peekResource(resources, Viewport)?.scale || 1));
            refresh();
            reveal();
          }
          at = pointer;
          tabs = [];
          downs = [];
          // Momentum: each view the pointer let go of coasts on, slowing, and stops at either end.
          for (const v of views.values()) {
            if (!v.v || (pressing && v === grab) || !(dt > 0)) continue;
            const before = v.y;
            put(v, v.y + v.v * dt);
            v.v *= Math.exp(-FRICTION * dt);
            if (v.y === before || Math.abs(v.v) < REST) rest(v);
          }
        }, { name: "fenrir.ui.preUpdate" })
        .addSystem(Schedule.PostUpdate, () => sync(), { name: "fenrir.ui.postUpdate", ...(renderer && { before: "fenrir.pixi.postUpdate" }) });
    },
  };
}

function set(canvas: HTMLCanvasElement, name: string, value: string | null): void {
  if (canvas.getAttribute(name) === value) return;
  if (value === null) canvas.removeAttribute(name);
  else canvas.setAttribute(name, value);
}
