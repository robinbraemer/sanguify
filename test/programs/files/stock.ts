import { Effect } from "effect"
import { Low } from "./shop/price.ts"

const half = (n: number): number => Math.floor(n / 2)
export const left = (name: string): number => half(name.length * 7)
export const take = (name: string, count: number): Effect.Effect<number, Low> => {
  const rest = left(name) - count
  return rest < 0 ? Effect.fail(new Low({ left: left(name) })) : Effect.succeed(rest)
}
export const label = (n: number): string => n > 2 ? "many" : "few"
