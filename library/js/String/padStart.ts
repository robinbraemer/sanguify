export const padStart = (s: string, length: number, fill = " "): string => {
  const missing = length - s.length
  if (missing <= 0 || fill === "") return s
  let pad = ""
  while (pad.length < missing) pad += fill
  return pad.slice(0, missing) + s
}

export const spaces = (s: string, n: number): string => s.padStart(n % 40)
export const zeros = (n: number): string => `${n}`.padStart(6, "0")
export const filled = (s: string, n: number, fill: string): string => s.padStart(n % 40, fill)
