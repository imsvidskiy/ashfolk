import { brookBankMask, hopTargets, Passage } from "../world/brooks.ts";
import type { CrossingSpan } from "../world/crossings.ts";
import type { WorldGrid } from "../world/world-grid.ts";

const SMALLEST_LINKED_REGION = 30;

export class BankRegions {
  readonly #grid: WorldGrid;
  readonly #isGround: Uint8Array;
  readonly #parent: Int32Array;
  readonly #size: Int32Array;

  constructor(grid: WorldGrid, passages: Uint8Array) {
    function passageOf(cell: number): Passage {
      const value = passages[cell];

      if (value === Passage.Ground) {
        return Passage.Ground;
      }

      return value === Passage.Brook ? Passage.Brook : Passage.Blocked;
    }

    const banks = brookBankMask(grid, passageOf);

    this.#grid = grid;
    this.#isGround = new Uint8Array(grid.cellCount);
    this.#parent = new Int32Array(grid.cellCount);
    this.#size = new Int32Array(grid.cellCount).fill(1);

    for (let cell = 0; cell < grid.cellCount; cell += 1) {
      this.#parent[cell] = cell;
      this.#isGround[cell] = passages[cell] === Passage.Ground ? 1 : 0;
    }

    for (let cell = 0; cell < grid.cellCount; cell += 1) {
      if (this.#isGround[cell] === 0) {
        continue;
      }

      this.#joinNeighbors(cell);

      if (banks[cell] === 0) {
        continue;
      }

      for (const target of hopTargets(grid, cell, passageOf)) {
        this.#union(cell, target);
      }
    }
  }

  isGround(cell: number): boolean {
    return cell >= 0 && this.#isGround[cell] === 1;
  }

  hasWideBank(cell: number): boolean {
    return this.isGround(cell) && this.#size[this.#find(cell)] >= SMALLEST_LINKED_REGION;
  }

  separates(first: number, second: number): boolean {
    const firstRoot = this.#find(first);
    const secondRoot = this.#find(second);

    if (firstRoot === secondRoot) {
      return false;
    }

    return Math.min(this.#size[firstRoot], this.#size[secondRoot]) >= SMALLEST_LINKED_REGION;
  }

  wouldJoin(crossing: CrossingSpan): boolean {
    const start = this.#grid.cellAt(crossing.startX, crossing.startZ);
    const end = this.#grid.cellAt(crossing.endX, crossing.endZ);

    return this.isGround(start) && this.isGround(end) && this.separates(start, end);
  }

  join(crossing: CrossingSpan): void {
    const start = this.#grid.cellAt(crossing.startX, crossing.startZ);
    const end = this.#grid.cellAt(crossing.endX, crossing.endZ);

    if (this.isGround(start) && this.isGround(end)) {
      this.#union(start, end);
    }
  }

  #joinNeighbors(cell: number): void {
    const grid = this.#grid;

    const column = grid.columnOf(cell);
    const row = grid.rowOf(cell);

    if (column + 1 < grid.cellsPerSide && this.#isGround[cell + 1] === 1) {
      this.#union(cell, cell + 1);
    }

    const below = cell + grid.cellsPerSide;

    if (row + 1 < grid.cellsPerSide && this.#isGround[below] === 1) {
      this.#union(cell, below);
    }
  }

  #find(cell: number): number {
    let root = cell;

    while (this.#parent[root] !== root) {
      this.#parent[root] = this.#parent[this.#parent[root]];
      root = this.#parent[root];
    }

    return root;
  }

  #union(first: number, second: number): void {
    const firstRoot = this.#find(first);
    const secondRoot = this.#find(second);

    if (firstRoot === secondRoot) {
      return;
    }

    const [larger, smaller] =
      this.#size[firstRoot] >= this.#size[secondRoot] ? [firstRoot, secondRoot] : [secondRoot, firstRoot];

    this.#parent[smaller] = larger;
    this.#size[larger] += this.#size[smaller];
  }
}
