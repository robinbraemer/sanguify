import { Data } from "effect"

export interface Line { readonly name: string; readonly count: number }
export class Low extends Data.TaggedError("Low")<{ readonly left: number }> {}

const half = (n: number): number => n / 2
export const price = (name: string): number => name === "book" ? 12 : half(name.length)
export function total(lines: ReadonlyArray<Line>): number {
  return lines.reduce((sum, l) => sum + price(l.name) * l.count, 0)
}
