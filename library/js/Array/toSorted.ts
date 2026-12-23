import { blood } from "transfuse"

export const toSorted = <A>(xs: ReadonlyArray<A>, compare: (a: A, b: A) => number): Array<A> => {
  let sorted = xs.slice()
  let width = 1
  while (width < sorted.length) {
    const next: Array<A> = []
    let start = 0
    while (start < sorted.length) {
      const middle = Math.min(start + width, sorted.length)
      const end = Math.min(middle + width, sorted.length)
      let i = start
      let j = middle
      while (i < middle && j < end) {
        const second: boolean = blood("library.to_sorted_after(f64) -> bool", compare(sorted[i]!, sorted[j]!))
        if (second) {
          next.push(sorted[j]!)
          j++
        } else {
          next.push(sorted[i]!)
          i++
        }
      }
      while (i < middle) {
        next.push(sorted[i]!)
        i++
      }
      while (j < end) {
        next.push(sorted[j]!)
        j++
      }
      start = end
    }
    sorted = next
    width *= 2
  }
  return sorted
}

interface User { readonly name: string; readonly age: number }
export const up = (xs: ReadonlyArray<number>): Array<number> => xs.filter((x) => x - x === 0).toSorted((a, b) => a - b)
export const down = (xs: ReadonlyArray<number>, x: number): Array<number> =>
  [...xs, 3, 1, x > 0 ? x : 2, 2].filter((n) => n - n === 0).toSorted((a, b) => b - a)
export const byLength = (xs: ReadonlyArray<string>): Array<string> =>
  [...xs, "ccc", "a", "bb", "d", "ee"].toSorted((a, b) => a.length - b.length)
export const byAge = (xs: ReadonlyArray<User>): Array<User> =>
  [...xs, ...xs].toSorted((a, b) => a.age % 3 - b.age % 3)
