# transfuse

Transfuse converts Effect TypeScript to native Blood. The goal is that people keep the code they have: convert an Effect program or package, use it from Blood, and convert it again when the original changes.

Everything below follows from three promises to the user:

1. **Same behavior.** A converted program does what the original does.
2. **No guessing.** Code without an exact counterpart is refused with file, line and reason. A refusal is a good result, a wrong program is the worst one.
3. **Readable output.** The result looks like Blood a person would write.

## Layout

| Path | Contents |
|---|---|
| `src/numbers.ts` | decides for every `number` whether it is `i64` or `f64` |
| `src/convert.ts` | types, structs, enums and how values flow between them |
| `src/emit.ts` | expressions, array and `Option` functions |
| `src/effects.ts` | effects, services, layers, functions and statements |
| `src/cli.ts` | command line, writes the Blood package |
| `exact/` | Blood code that formats floats like JavaScript, copied into packages that need it |
| `test/compare.ts` | runs each function as TypeScript and as Blood on the same inputs |
| `test/oracle.ts` | child process that runs the TypeScript side |
| `test/fuzz.ts` | writes random functions and compares them |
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
- **Extend `test/fuzz.ts`** when a new expression is supported. Fixed examples miss combinations.
- **Check that a new test can fail.** Break the converter on purpose once and see the test notice.
- **No JavaScript runtime in the output.** Use Blood's standard library or write the code in place. `exact/` is the only exception, and `--native` must work without it.
- **Never edit generated Blood.** Change the converter and generate again. That is what lets users convert again after an upstream change.
- **Keep the README true.** Its support table, example and numbers come from real runs. After a change to the output, copy `out/orders/main.blood` to `examples/orders.blood` and update the excerpt.
- Use Bun, not npm. Use Effect in TypeScript where it handles errors or resources.

## Where JavaScript and Blood differ

These have all caused wrong results before:

- A `number` can be `NaN`, infinite or `-0`, an `i64` can't. `1 / -0` makes the lost sign visible. Convert the operands to `f64` before an operation, not its result afterwards.
- `Math.floor` and its relatives give an integer only if their operand is certainly finite.
- `Math.max` returns `NaN` if any argument is `NaN`. In Blood that is `std.f64.maximum`, not `std.num.max`.
- `s.length` counts UTF-16 units, Blood's `len()` counts bytes.
- Blood prints `5.0`, JavaScript prints `5`.
- An `Option` counts as an effect at run time. Decide by the type.

## Working with Blood

- Blood is pre-alpha and changes. `blood guide TOPIC` describes the installed version.
- A number without a typed neighbor needs a suffix: `4i64 % 3`, `0.5f64 > 0.5`.
- Closures can't be stored. Effects kept in a `const` are written out where they run, and passed effects become closure parameters.
- `blood test --seeds N` runs only the random tests, plain `blood test` only 8 random cases. Run both.
- `$` in a Blood string is written `$$`.
