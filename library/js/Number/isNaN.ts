export const isNaN = (n: number): boolean => n !== n

export const half = (x: number): boolean => Number.isNaN(x / 2)
export const or = (x: number, y: number): number => Number.isNaN(x) ? y : x
export const known = (xs: ReadonlyArray<number>): number => xs.filter((x) => !Number.isNaN(x)).length
