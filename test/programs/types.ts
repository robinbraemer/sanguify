import { Schema } from "effect"

// Types the checker has worked out, and unions of which one case is left.
type Name = "a first name" | "secondName"
const counts: Readonly<Record<Name, number>> = { "a first name": 1, secondName: 2 }
const look = (n: number): number => counts.secondName + counts["a first name"] * n
interface Labels { readonly "with space": string; readonly plain: string; readonly "404": number }
const labels = (s: string, n: number): Labels => ({ "with space": s, plain: s + "!", "404": n })
const both = (x: { readonly a: number } & { readonly b: string }): string => x.b + x.a
const picked = (x: Omit<Labels, "404">): string => x["with space"] + x.plain
const wide = (n: number): { readonly one: number; readonly two: number; readonly three: number; readonly four: number; readonly five: number } => ({ one: n, two: 2, three: 3, four: 4, five: n + 5 })

const roles = ["reader", "writer"] as const
const rolesOf = (admin: boolean): ReadonlyArray<string> => admin ? ["admin", ...roles] : roles
const known = (s: string, n: number): string => `${roles.some((r) => r === s)}${roles[1]}${roles.length + n}`
const pair = (n: number): readonly [string, string] => [`${n}`, "b"]

type UserId = string & { readonly UserId: unique symbol }
const idOf = (id: UserId): string => `${id}!`

const Kind = Schema.Literals(["a", "b"])
const Hit = Schema.Struct({ kind: Kind, at: Schema.Number, note: Schema.optional(Schema.String) })
type Hit = typeof Hit.Type
const hit = (n: number): Hit => n > 0 ? { kind: "a", at: n } : { kind: "b", at: -n, note: "less" }
const say = (h: Hit): string => `${h.kind}${h.at}${h.note ?? "-"}`

type Tree = { readonly _tag: "Leaf"; readonly n: number } | { readonly _tag: "Pair"; readonly a: number; readonly b: number }
const chosen = (t: Tree): number => t._tag === "Leaf" ? t.n : t.a + t.b
const maybe = (t: Tree | undefined): number => t === undefined ? 0 : t._tag === "Pair" ? t.a + t.b : t.n
type Way = { readonly _tag: "Walk" } | { readonly _tag: "Ride"; readonly stops: number } | { readonly _tag: "Fly"; readonly from: string }
const third = (w: Way): number => w._tag === "Walk" ? 0 : w._tag === "Ride" ? w.stops : w.from.length
const left = (w: { readonly way: Way }): number => { if (w.way._tag === "Fly") return 1; if (w.way._tag === "Ride") return w.way.stops; return -1 }
const apart = (w: Way, n: number): number => { if (w._tag === "Fly") return 1; if (n > 3) return n; if (w._tag === "Ride") return w.stops; return -1 }
const early = (t: Tree): number => { if (t._tag === "Leaf") return t.n * 2; const s = t.a + t.b; return s + 1 }
const steps = (t: Tree | undefined): number => { if (t === undefined) return 0; if (t._tag !== "Pair") return t.n; return t.a - t.b }
const loop = (ts: ReadonlyArray<Tree>): number => { let sum = 0; for (const t of ts) { if (t._tag === "Leaf") { sum += t.n; continue } sum -= t.a } return sum }
const only = (t: Tree): number => { let n = 1; if (t._tag === "Leaf") { n += t.n } return n }
