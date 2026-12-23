export const isNaN_ = (n: number): boolean => n !== n

export const half = (x: number): boolean => isNaN(x / 2)
export const none = (x: number): boolean => isNaN((x - x) / 0)
export const or = (x: number, y: number): number => isNaN(x) ? y : x
