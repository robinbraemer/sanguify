/**
 * Calls a function of Blood itself: `blood(".trim", s)` is `s.trim()`, `blood("std.text.join", xs, ", ")`
 * is `std.text.join(xs, ", ")`. Only for what TypeScript can't say well. It looks at its arguments,
 * changes nothing and gives a new value.
 */
export const blood = <A>(name: string, ..._args: ReadonlyArray<unknown>): A => { throw new Error(`${name} is a function of Blood`) }
