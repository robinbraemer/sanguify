export const String_ = <A extends string | number | boolean>(value: A): string => `${value}`

export const number = (n: number): string => String(n / 4)
export const text = (s: string): string => String(s)
export const flag = (b: boolean): string => String(b)
