export const concat = (s: string, more: string): string => s + more

export const two = (a: string, b: string): string => a.concat(b)
export const wide = (s: string): string => "😀".concat(s).concat("")
