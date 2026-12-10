/** Row-major index of cell (x, y) in a width-wide grid. */
export function cellIndex(x: number, y: number, width: number): number {
  return y * width + x
}

/** True if (x, y) lies inside a width x height grid. */
export function inBounds(x: number, y: number, width: number, height: number): boolean {
  return x >= 0 && y >= 0 && x < width && y < height
}
