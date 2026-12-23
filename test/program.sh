#!/bin/zsh
# test/program.sh [--native] PROGRAM.ts  converts and builds a program, then compares its output with the original
cd ${0:a:h}/..
flag=(); [[ $1 == --native ]] && { flag=(--native); shift }
n=${1:t:r}; o=out/$n${flag:+-native}
bun src/cli.ts --no-check $flag $1 $o > /dev/null || exit 1
(cd $o && blood build -o app 2>&1 | grep -v '^ok') && exit 1
bun $1 > $o/original.txt && $o/app > $o/blood.txt || exit 1
d=$(diff $o/original.txt $o/blood.txt | grep -c '^[<>]')
echo "$n${flag:+ --native}: $(wc -l < $o/original.txt | tr -d ' ') lines, $d different"
