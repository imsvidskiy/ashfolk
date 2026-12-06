import type { Vector3 } from "three/webgpu";
import type { SimulationCommand } from "../../simulation/commands.ts";
import type { GrabTarget, HeldView } from "../../simulation/hand/grab-target.ts";
import type { ScreenPoint } from "../input/ground-picker.ts";
import type { ToolGestures } from "../input/pointer-controls.ts";

interface CloudTarget {
  readonly id: number;
  readonly kind: "cloud";
}

export type HandTarget = CloudTarget | GrabTarget;

export interface CloudDragControls {
  readonly begin: (cloudId: number, screen: ScreenPoint) => boolean;
  readonly cancel: () => void;
  readonly end: () => void;
  readonly move: (screen: ScreenPoint) => void;
}

type CommandSink = (command: SimulationCommand) => void;

type HandPicker = (point: Vector3 | null, screen: ScreenPoint) => HandTarget | null;

type HandState = "holding" | "holdingCloud" | "idle" | "putAway";

export type HandCursor = "blocked" | "closed" | "none" | "open";

export class HandTool implements ToolGestures {
  readonly canHoldThroughPinch = true;
  readonly #clouds: CloudDragControls | null;
  readonly #pick: HandPicker;
  readonly #send: CommandSink;
  #carriedX = Number.NaN;
  #carriedZ = Number.NaN;
  #hovered: GrabTarget | null = null;
  #hoveredCloud: number | null = null;
  #state: HandState = "putAway";
  #target: HandTarget | null = null;
  #targetScreen: ScreenPoint | null = null;

  constructor(send: CommandSink, pick: HandPicker, clouds: CloudDragControls | null = null) {
    this.#send = send;
    this.#pick = pick;
    this.#clouds = clouds;
  }

  get hovered(): GrabTarget | null {
    return this.#hovered;
  }

  get hoveredCloud(): number | null {
    return this.#hoveredCloud;
  }

  select(isSelected: boolean): void {
    if (!isSelected) {
      this.cancel();
      this.#state = "putAway";
      this.#hovered = null;
      this.#hoveredCloud = null;
      this.#target = null;
      this.#targetScreen = null;

      return;
    }

    if (this.#state === "putAway") {
      this.#state = "idle";
    }
  }

  isActive(): boolean {
    return this.#state !== "putAway";
  }

  cursor(held: HeldView | null): HandCursor {
    if (this.#state === "putAway") {
      return "none";
    }

    if (this.#state === "idle") {
      return "open";
    }

    if (this.#state === "holdingCloud") {
      return "closed";
    }

    return held !== null && !held.isPlaceable ? "blocked" : "closed";
  }

  hover(point: Vector3 | null, screen: ScreenPoint | null): void {
    if (this.#state !== "idle" || screen === null) {
      this.#hovered = null;
      this.#hoveredCloud = null;

      return;
    }

    const picked = this.#resolvePick(point, screen);

    if (picked === null) {
      this.#hovered = null;
      this.#hoveredCloud = null;

      return;
    }

    if (picked.kind === "cloud") {
      this.#hovered = null;
      this.#hoveredCloud = picked.id;

      return;
    }

    this.#hovered = picked;
    this.#hoveredCloud = null;
  }

  canBegin(point: Vector3 | null, screen: ScreenPoint): boolean {
    const picked = this.isActive() ? this.#resolvePick(point, screen) : null;

    this.#target = picked;
    this.#targetScreen = picked === null ? null : screen;

    return picked !== null;
  }

  begin(): void {
    const target = this.#target;
    const screen = this.#targetScreen;

    this.#target = null;
    this.#targetScreen = null;

    if (!this.isActive() || target === null) {
      return;
    }

    this.cancel();

    if (target.kind === "cloud") {
      if (this.#clouds !== null && screen !== null && this.#clouds.begin(target.id, screen)) {
        this.#state = "holdingCloud";
        this.#hovered = null;
        this.#hoveredCloud = null;
      }

      return;
    }

    this.#send({ target, type: "grab" });
    this.#state = "holding";
    this.#hovered = null;
    this.#hoveredCloud = null;
    this.#carriedX = Number.NaN;
    this.#carriedZ = Number.NaN;
  }

  move(point: Vector3 | null, screen?: ScreenPoint): void {
    if (this.#state === "holdingCloud") {
      if (this.#clouds !== null && screen !== undefined) {
        this.#clouds.move(screen);
      }

      return;
    }

    if (this.#state !== "holding" || point === null) {
      return;
    }

    if (point.x === this.#carriedX && point.z === this.#carriedZ) {
      return;
    }

    this.#carriedX = point.x;
    this.#carriedZ = point.z;
    this.#send({ type: "carry", x: point.x, z: point.z });
  }

  end(): void {
    if (this.#state === "holdingCloud") {
      this.#state = "idle";
      this.#clouds?.end();

      return;
    }

    if (this.#state !== "holding") {
      return;
    }

    this.#state = "idle";
    this.#send({ type: "drop" });
  }

  cancel(): void {
    if (this.#state === "holdingCloud") {
      this.#state = "idle";
      this.#clouds?.cancel();

      return;
    }

    if (this.#state !== "holding") {
      return;
    }

    this.#state = "idle";
    this.#send({ type: "cancelGrab" });
  }

  #resolvePick(point: Vector3 | null, screen: ScreenPoint): HandTarget | null {
    const picked = this.#pick(point, screen);

    if (picked !== null && picked.kind === "cloud" && this.#clouds === null) {
      return null;
    }

    return picked;
  }
}
