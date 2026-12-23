# transfuse

Transfuse converts existing code to native Blood, so that nobody has to rewrite it by hand or pay an agent to do it. Effect 4 TypeScript is the first source language. Plain TypeScript, Kotlin, Java, Go and others are meant to follow.

There are two uses, and both have to work:

- **Move once.** The project is converted, an agent finishes what was refused, and people go on in Blood. They edit the result, so it has to be code they want to own.
- **Follow the original.** Others maintain the source, and it is converted again whenever it changes. The same input has to give the same output, and nothing may need edits inside generated files.

Most users arrive by giving an agent the link to this repository. The command, its messages and the README have to be enough for it.

Everything below follows from three promises to the user:

1. **Same behavior.** A converted program does what the original does.
2. **No guessing.** Code without an exact counterpart is refused with file, line and reason. A refusal is a good result, a wrong program is the worst one.
3. **Readable output.** The result looks like Blood a person would write.

## Layout

| Path | Contents |
|---|---|
| `src/numbers.ts` | decides for every `number` whether it is `i64` or `f64` |
| `src/sharing.ts` | finds objects that two names share while one of them changes |
| `src/convert.ts` | types, structs, enums and how values flow between them |
| `src/emit.ts` | expressions, array and `Option` functions |
| `src/effects.ts` | effects, services, layers, functions and statements |
| `src/package.ts` | converts one file and writes the Blood package |
| `src/compare.ts` | runs each function as TypeScript and as Blood on the same inputs |
| `src/oracle.ts` | child process that runs the TypeScript side |
| `src/cli.ts` | the command: convert, compare, build, measure |
| `exact/` | Blood code that formats floats like JavaScript, copied into packages that need it |
| `test/compare.ts` | the comparison with details for every function |
| `test/refused.ts` | code that has to be refused, with the reason |
| `test/fuzz.ts` | writes random functions and compares them |
| `test/fuzz_sharing.ts` | writes random functions that pass changing objects around |
| `test/program.sh` | converts a whole program and compares its output |
| `examples/` | programs for the README, `orders.blood` is generated |
| `out/` | generated, not in git |

The classes build on each other: `Converter`, `Emitter`, `EffectConverter`.

## Commands

`blood` must be on the `PATH`.

```sh
bun run check                         # types only
bun run test                          # everything, needed before a commit
bun run compare test/programs/pure.ts # one program, function by function
bun run fuzz --seed 7                 # 60 random functions
```

## Rules

- **Start from a failing comparison.** To fix a bug or add a feature, first put the smallest TypeScript that shows it into `test/programs/pure.ts` or `examples/`, then change the converter.
- **The original decides what is right.** Compare against TypeScript, never against what the output should probably be.
- **Refuse what you don't handle.** That includes options and extra arguments: an ignored option is a wrong program. Add the case to `test/refused.ts`.
- **Extend `test/fuzz.ts`** when a new expression is supported. Fixed examples miss combinations.
- **Check that a new test can fail.** Break the converter on purpose once and see the test notice.
- **No JavaScript runtime in the output.** Use Blood's standard library or write the code in place. `exact/` is the only exception, and `--native` must work without it.
- **Never fix generated Blood in this repository.** Change the converter and generate again.
- **Only Effect 4.** Older versions are refused, not supported.
- **The README sells the finished tool with real output.** A visitor should get the value in the first lines. Its terminal output, code, numbers and support table come from real runs, and what doesn't work yet is said so. After a change to the output, copy `out/orders/main.blood` to `examples/orders.blood` and update the excerpt.
- Use Bun, not npm. Use Effect in TypeScript where it handles errors or resources.

## Direction

- **Keep the source language apart from Blood.** Reading types and meaning is specific to TypeScript and Effect, while borrowing, layout and printing belong to Blood. A second language should only need a new first half.
- **Generate a syntax tree, not text.** The converter builds Blood as strings. Blood's compiler has a syntax tree, a parser and a printer (`compiler/syntax`, `compiler/print`), written in Blood. They are the target once the Blood half is written in Blood too. Until then, don't add code that inspects generated strings.

## Where JavaScript and Blood differ

These have all caused wrong results before:

- JavaScript hands on the same object, Blood copies or moves it. That is the same only if nobody changes it afterwards. `src/sharing.ts` refuses the rest.
- A `number` can be `NaN`, infinite or `-0`, an `i64` can't. `1 / -0` makes the lost sign visible. Convert the operands to `f64` before an operation, not its result afterwards.
- `Math.floor` and its relatives give an integer only if their operand is certainly finite.
- `Math.max` returns `NaN` if any argument is `NaN`. In Blood that is `std.f64.maximum`, not `std.num.max`.
- `s.length` counts UTF-16 units, Blood's `len()` counts bytes.
- Blood prints `5.0`, JavaScript prints `5`.

## Where Effect and Blood differ

- `Effect.raceFirst` is Blood's `race`. `Effect.race` waits for a success, and if both sides fail it reports the earliest error, while Blood's `race_ok` reports the first one in the code.
- `Effect.repeat` with a schedule returns the schedule's output, with `{ times }` the effect's.
- Blood catch arms for errors that can't happen are rejected.
- An `Option` counts as an effect at run time. Decide by the type.

## Working with Blood

- Blood is pre-alpha and changes. `blood guide TOPIC` describes the installed version.
- A number without a typed neighbor needs a suffix: `4i64 % 3`, `0.5f64 > 0.5`.
- Closures can't be stored. Effects kept in a `const` are written out where they run, and passed effects become closure parameters.
- `blood test --seeds N` runs only the random tests, plain `blood test` only 8 random cases. Run both.
- `$` in a Blood string is written `$$`.
