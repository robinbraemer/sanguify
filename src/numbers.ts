// Decides for every `number` whether it is an integer (i64) or a float (f64).
// A fraction spreads along assignments, never backwards: an integer converts on its way into a float.
// Inside containers there is no place to convert, so those slots share one type.
import ts from "typescript"

export class Numbers {
  private parent = new Map<string, string>()
  private float = new Set<string>()
  private ids = new Map<object, number>()
  constructor(readonly checker: ts.TypeChecker) {}

  id(o: object): string {
    if (!this.ids.has(o)) this.ids.set(o, this.ids.size)
    return `#${this.ids.get(o)}`
  }
  find(k: string): string {
    const p = this.parent.get(k)
    if (p === undefined || p === k) return k
    const r = this.find(p)
    this.parent.set(k, r)
    return r
  }
  union(a: string, b: string): void {
    const x = this.find(a), y = this.find(b)
    if (x === y) return
    this.parent.set(x, y)
    if (this.float.has(x)) this.float.add(y)
  }
  markFloat(k: string): void { this.float.add(this.find(k)) }
  private edges: Array<[string, string]> = []
  /** A value goes from `a` to `b`. */
  move(t: ts.Type, a: string, b: string): void {
    if (t.flags & ts.TypeFlags.NumberLike) this.edges.push([a, b])
    else if (t.isUnion() && t.types.every((x) => x.flags & (ts.TypeFlags.NumberLike | ts.TypeFlags.Undefined | ts.TypeFlags.Null))) this.edges.push([a, b])
    else this.link(t, a, b)
  }
  settle(): void {
    for (let again = true; again;) {
      again = false
      for (const [a, b] of this.edges) if (this.isFloat(a) && !this.isFloat(b)) { this.markFloat(b); again = true }
    }
  }
  isFloat(k: string): boolean { return this.float.has(this.find(k)) }

  /** Links two places of the same shape: numbers directly, containers by their type arguments. */
  link(t: ts.Type, a: string, b: string, depth = 0): void {
    if (a === b || depth > 4) return
    if (t.flags & ts.TypeFlags.NumberLike) return this.union(a, b)
    if (t.isUnion()) { for (const m of t.types) this.link(m, a, b, depth + 1); return }
    const f = t.getCallSignatures()[0]
    if (f) {
      f.getParameters().forEach((p, i) => this.link(this.checker.getTypeOfSymbol(p), `${a}.p${i}`, `${b}.p${i}`, depth + 1))
      this.link(f.getReturnType(), `${a}.r`, `${b}.r`, depth + 1)
      return
    }
    typeArgs(this.checker, t).forEach((x, i) => this.link(x, `${a}.${i}`, `${b}.${i}`, depth + 1))
  }
}

export const typeArgs = (checker: ts.TypeChecker, t: ts.Type): readonly ts.Type[] =>
  (t as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference ? checker.getTypeArguments(t as ts.TypeReference) : t.aliasTypeArguments ?? []
