// Whatever has the type of a list is one.
export const isArray = <A>(xs: ReadonlyArray<A>): boolean => true

export const always = (xs: ReadonlyArray<number>): boolean => Array.isArray(xs)
export const empty = (s: string): boolean => Array.isArray([s])
