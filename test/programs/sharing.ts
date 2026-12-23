// Values that change under one name, or are copied only after their last change.
interface Box { count: number }
interface Outer { inner: Box }
interface Bag { items: Array<number> }
const bump = (b: Box): void => { b.count = b.count + 1 }
const total = (xs: ReadonlyArray<number>): number => xs.reduce((a, b) => a + b, 0)

const local = (n: number): number => {
  const a: Box = { count: n }
  a.count = a.count + 1
  return a.count
}
const viaCall = (n: number): number => {
  const a: Box = { count: n }
  bump(a)
  bump(a)
  return a.count
}
const lastUse = (n: number): number => {
  const a: Box = { count: n }
  a.count = a.count + 1
  const o: Outer = { inner: a }
  return o.inner.count
}
const built = (n: number): number => {
  const l: Array<number> = [n]
  for (let i = 0; i < 3; i++) l.push(i)
  const a: Bag = { items: l }
  return a.items.length
}
const filledInLoop = (n: number): number => {
  const l: Array<Box> = []
  for (let i = 0; i < 3; i++) {
    const b: Box = { count: i + n }
    b.count++
    l.push(b)
  }
  return l[2]!.count
}
const copyAfterChange = (n: number): number => {
  const l: Array<number> = [n]
  l.push(2)
  const m = l
  return m.length + l.length
}
const read = (n: number): number => {
  const l: Array<number> = [n]
  const before = total(l)
  l.push(1)
  return before + l.length
}
const ownCopy = (n: number): number => {
  const l: Array<number> = [n]
  const m = [...l]
  m.push(1)
  return l.length * 10 + m.length
}
const collected = (n: number): number => {
  const l: Array<number> = [n]
  const from = [1, 2]
  from.forEach((x) => { l.push(x) })
  return l.length
}
const listChanges = (n: number): string => {
  const l: Array<{ readonly size: number }> = [{ size: n }]
  const m = l.filter((x) => x.size > 1)
  l.push({ size: 2 })
  return `${l.length} ${m.length}`
}
