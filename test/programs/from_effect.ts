import { Array, Option, Predicate, pipe } from "effect"

// Functions of Effect that are read from its own source. None of them has an entry in the library.
interface User { readonly name: string; readonly age: number }

export const appendAllNumbers = (xs: ReadonlyArray<number>, ys: ReadonlyArray<number>): Array<number> => Array.appendAll(xs, ys)
export const appendAllTexts = (xs: ReadonlyArray<string>, ys: ReadonlyArray<string>): Array<string> => pipe(xs, Array.appendAll(ys))

export const dropSome = (xs: ReadonlyArray<number>, n: number): Array<number> => Array.drop(xs, n % 9)
export const dropTwo = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.drop(2))
export const dropMany = (xs: ReadonlyArray<string>, n: number): Array<string> => Array.drop(xs, n)

export const dropWhileOver = (xs: ReadonlyArray<number>, limit: number): Array<number> => Array.dropWhile(xs, (x) => x > limit)
export const dropWhileFull = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.dropWhile((s) => s !== ""))
export const dropWhilePlaced = (xs: ReadonlyArray<string>): Array<string> => Array.dropWhile(xs, (s, i) => s.length >= i)

export const everyOver = (xs: ReadonlyArray<number>, limit: number): boolean => Array.every(xs, (x) => x > limit)
export const everyFull = (xs: ReadonlyArray<string>): boolean => pipe(xs, Array.every((s) => s !== ""))
export const everyPlaced = (xs: ReadonlyArray<string>): boolean => Array.every(xs, (s, i) => s.length >= i)

export const filterOver = (xs: ReadonlyArray<number>, limit: number): Array<number> => Array.filter(xs, (x) => x > limit)
export const filterLong = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.filter((s) => s.length > 1))
export const filterEven = (xs: ReadonlyArray<string>): Array<string> => Array.filter(xs, (_, i) => i % 2 === 0)

export const findFirstIndexOver = (xs: ReadonlyArray<number>, limit: number): Option.Option<number> => Array.findFirstIndex(xs, (x) => x > limit)
export const findFirstIndexEmpty = (xs: ReadonlyArray<string>): number => pipe(xs, Array.findFirstIndex((s) => s === ""), Option.getOrElse(() => -1))
export const findFirstIndexPlaced = (xs: ReadonlyArray<string>): Option.Option<number> => Array.findFirstIndex(xs, (s, i) => s.length === i)

export const flatMapTwice = (xs: ReadonlyArray<number>, by: number): Array<number> => Array.flatMap(xs, (x) => [x, x * by])
export const flatMapWords = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.flatMap((x) => x.split(" ")))
export const flatMapPlaced = (xs: ReadonlyArray<string>): Array<string> => Array.flatMap(xs, (s, i) => [`${i}`, s])

export const getNumber = (xs: ReadonlyArray<number>, i: number): Option.Option<number> => Array.get(xs, i % 7)
export const getText = (xs: ReadonlyArray<string>, i: number): Option.Option<string> => pipe(xs, Array.get(i % 7))
export const getUser = (xs: ReadonlyArray<User>): number => Option.match(Array.get(xs, 1), { onNone: () => -1, onSome: (u) => u.age })

export const headNumber = (xs: ReadonlyArray<number>): Option.Option<number> => Array.head(xs)
export const headText = (xs: ReadonlyArray<string>): string => pipe(xs, Array.head, Option.getOrElse(() => "none"))

export const isArrayEmptyNumbers = (xs: Array<number>): boolean => Array.isArrayEmpty(xs)
export const isArrayEmptyTexts = (xs: Array<string>): string => pipe(xs, Array.isArrayEmpty) ? "yes" : "no"

export const isArrayNonEmptyNumbers = (xs: Array<number>): boolean => Array.isArrayNonEmpty(xs)
export const isArrayNonEmptyTexts = (xs: Array<string>): string => pipe(xs, Array.isArrayNonEmpty) ? "yes" : "no"

export const isReadonlyArrayEmptyNumbers = (xs: ReadonlyArray<number>): boolean => Array.isReadonlyArrayEmpty(xs)
export const isReadonlyArrayEmptyTexts = (xs: ReadonlyArray<string>): string => pipe(xs, Array.isReadonlyArrayEmpty) ? "yes" : "no"

export const isReadonlyArrayNonEmptyNumbers = (xs: ReadonlyArray<number>): boolean => Array.isReadonlyArrayNonEmpty(xs)
export const isReadonlyArrayNonEmptyTexts = (xs: ReadonlyArray<string>): string => pipe(xs, Array.isReadonlyArrayNonEmpty) ? "yes" : "no"

export const lastNumber = (xs: ReadonlyArray<number>): Option.Option<number> => Array.last(xs)
export const lastText = (xs: ReadonlyArray<string>): string => pipe(xs, Array.last, Option.getOrElse(() => "none"))

export const lengthNumbers = (xs: ReadonlyArray<number>): number => Array.length(xs)
export const lengthTexts = (xs: ReadonlyArray<string>): number => pipe(xs, Array.length)

export const mapPlus = (xs: ReadonlyArray<number>, by: number): Array<number> => Array.map(xs, (x) => x + by)
export const mapNamed = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.map((s) => `${s}.`))
export const mapPlaced = (xs: ReadonlyArray<string>): Array<string> => Array.map(xs, (s, i) => `${i}:${s}`)
export const mapLengths = (xs: ReadonlyArray<string>): Array<number> => pipe(xs, Array.map((s) => s.length))

export const reduceSum = (xs: ReadonlyArray<number>, start: number): number => Array.reduce(xs, start, (b, x) => b + x)
export const reduceJoined = (xs: ReadonlyArray<string>): string => pipe(xs, Array.reduce("", (b, s) => b + s))
export const reducePlaced = (xs: ReadonlyArray<string>): number => Array.reduce(xs, 0, (b, s, i) => b + s.length * i)

export const someOver = (xs: ReadonlyArray<number>, limit: number): boolean => Array.some(xs, (x) => x > limit)
export const someEmpty = (xs: ReadonlyArray<string>): boolean => pipe(xs, Array.some((s) => s === ""))
export const somePlaced = (xs: ReadonlyArray<string>): boolean => Array.some(xs, (s, i) => s.length === i)

export const takeSome = (xs: ReadonlyArray<number>, n: number): Array<number> => Array.take(xs, n % 9)
export const takeTwo = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.take(2))
export const takeMany = (xs: ReadonlyArray<string>, n: number): Array<string> => Array.take(xs, n)

export const takeWhileOver = (xs: ReadonlyArray<number>, limit: number): Array<number> => Array.takeWhile(xs, (x) => x > limit)
export const takeWhileFull = (xs: ReadonlyArray<string>): Array<string> => pipe(xs, Array.takeWhile((s) => s !== ""))
export const takeWhilePlaced = (xs: ReadonlyArray<string>): Array<string> => Array.takeWhile(xs, (s, i) => s.length >= i)

export const optionExistsBig = (a: Option.Option<number>): boolean => Option.exists(a, (n) => n > 100)
export const optionExistsEmpty = (a: Option.Option<string>): boolean => pipe(a, Option.exists((s) => s === ""))

export const optionFilterSmall = (a: Option.Option<number>): Option.Option<number> => Option.filter(a, (n) => n < 100)
export const optionFilterNamed = (a: Option.Option<string>, b: string): Option.Option<string> => a.pipe(Option.filter((s) => s !== b), Option.map((s) => `${s}.`))

export const optionFromNullishOrText = (s: string | undefined): Option.Option<string> => Option.fromNullishOr(s)
export const optionFromNullishOrOrNull = (s: string | null): Option.Option<string> => Option.fromNullishOr(s)
export const optionFromNullishOrThere = (s: string): string => Option.getOrElse(Option.fromNullishOr(s), () => "none")

export const optionFromUndefinedOrText = (s: string | undefined): Option.Option<string> => Option.fromUndefinedOr(s)
export const optionFromUndefinedOrThere = (n: number): number => Option.getOrElse(Option.fromUndefinedOr(n), () => -1)
export const optionFromUndefinedOrLast = (xs: ReadonlyArray<string>): Option.Option<string> => Option.fromUndefinedOr(xs.at(-1))

export const optionOrElseSecond = (a: Option.Option<number>, b: Option.Option<number>): Option.Option<number> => Option.orElse(a, () => b)
export const optionOrElsePiped = (a: Option.Option<string>, b: string): Option.Option<string> => a.pipe(Option.orElse(() => Option.some(b)))

export const optionToArrayNumber = (a: Option.Option<number>): Array<number> => Option.toArray(a)
export const optionToArrayText = (a: Option.Option<string>): number => pipe(a, Option.toArray).length

export const predicateIsNotNullishCount = (s: string | undefined): number => Predicate.isNotNullish(s) ? 1 : 0
export const predicateIsNotNullishText = (s: string | null): string => Predicate.isNotNullish(s) ? "yes" : "no"
export const predicateIsNotNullishNumber = (n: number): boolean => Predicate.isNotNullish(n)

export const predicateIsNotUndefinedNumber = (n: number | undefined): boolean => Predicate.isNotUndefined(n)
export const predicateIsNotUndefinedText = (s: string | undefined): string => Predicate.isNotUndefined(s) ? "yes" : "no"
