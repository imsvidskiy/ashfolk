import type { WorldGrid } from "../world/world-grid.ts";

export function boxBlurArray(values: Float32Array, size: number, radius: number, passes = 1): Float32Array {
  const across = new Float32Array(values.length);
  const result = new Float32Array(values.length);

  function blurLine(source: Float32Array, target: Float32Array, first: number, stride: number): void {
    let sum = 0;
    let count = 0;

    for (let index = 0; index < Math.min(radius, size); index += 1) {
      sum += source[first + index * stride];
      count += 1;
    }

    for (let index = 0; index < size; index += 1) {
      const entering = index + radius;
      const leaving = index - radius - 1;

      if (entering < size) {
        sum += source[first + entering * stride];
        count += 1;
      }

      if (leaving >= 0) {
        sum -= source[first + leaving * stride];
        count -= 1;
      }

      target[first + index * stride] = sum / count;
    }
  }

  for (let pass = 0; pass < passes; pass += 1) {
    const source = pass === 0 ? values : result;

    for (let row = 0; row < size; row += 1) {
      blurLine(source, across, row * size, 1);
    }

    for (let column = 0; column < size; column += 1) {
      blurLine(across, result, column, size);
    }
  }

  return result;
}

export function boxBlur(grid: WorldGrid, values: Float32Array, radius: number, passes = 1): Float32Array {
  return boxBlurArray(values, grid.cellsPerSide, radius, passes);
}
