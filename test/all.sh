#!/bin/zsh
# test/all.sh [FUZZ_SEEDS]  runs every check, a few at a time
cd ${0:a:h}/..; mkdir -p out
command -v blood > /dev/null || { echo "blood is not on the PATH"; exit 1 }
logs=$(mktemp -d); trap "rm -rf $logs" EXIT
types() { bunx tsc && echo "types: ok" }
# fixed examples and random cases need separate runs: `--seeds` skips the examples
text() { { cd exact && blood test && blood test --seeds 20000 } > $logs/text.out 2>&1 && echo "number text: ok" || { tail -30 $logs/text.out; return 1 } }
program() { local r=$(test/program.sh $1 2>&1); echo $r; [[ $r == *", 0 different" ]] }
example() { program examples/orders.ts && { diff -q examples/orders.blood out/orders/main.blood > /dev/null || { echo "examples/orders.blood is out of date: copy out/orders/main.blood over it"; return 1 } } }
jobs_=(types text example "program examples/values.ts" "program examples/perf.ts" "program test/programs/numbers.ts" "program test/programs/effects.ts" "program test/programs/files.ts" "program test/programs/concurrency.ts" "bun test/refused.ts" "bun test/prove.ts" "bun test/gaps.ts")
for p in examples/*.ts test/programs/{pure,loops,effects,concurrency,sharing,library,files,types,schema,destructuring,from_effect}.ts; do jobs_+=("bun test/compare.ts $p"); done
for e in library/*/*/*.ts; do jobs_+=("bun src/cli.ts prove --brief $e"); done
for s in $(seq 1 ${1:-5}); do jobs_+=("bun test/fuzz.ts --seed $s" "bun test/fuzz_sharing.ts --seed $s" "bun test/fuzz_schema.ts --seed $s"); done
# PART=1/4 runs every fourth job, starting with the first
part=${PART:-1/1}; picked=(); for i in {${part%/*}..$#jobs_..${part#*/}}; do picked+=("$jobs_[$i]"); done; jobs_=($picked)
for i in {1..$#jobs_}; do
  while (( ${#jobstates} >= 4 )); do sleep 0.1; done
  { ${=jobs_[$i]} > $logs/$i 2>&1; echo $? > $logs/$i.code } &
done
wait
bad=0
for i in {1..$#jobs_}; do cat $logs/$i; [[ $(<$logs/$i.code) == 0 ]] || { echo "FAILED: $jobs_[$i]"; bad=1 }; done
exit $bad
