// The safety rules have to answer at once whatever a command looks like: they run before it does, on the same thread
// as everything else, so a pattern that backtracks freezes the whole assistant. Run: npm test
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASK, BLOCK, SAFE, classifyCommand } from '../safety.mjs';

const LIMIT = 2000; // ms for one command: far more than it takes, far less than a freeze
const sp = (n) => ' '.repeat(n);
const slow = {
  'a loop over file names': 'for f in alpha.txt beta.txt gamma.txt delta.txt; do cp $f b; echo $f; done',
  'a loop over many names': `for f in ${'some-long-file-name.txt '.repeat(500)}; do cp $f b; echo $f; done`,
  'a loop over one long name': `for f in ${'a'.repeat(5000)}; do cp $f b; echo $f; done`,
  'spaces before the loop': `cd a${sp(5000)}&& for f in a b; do cp $f b; done`,
  'spaces after cd': `cd ${sp(5000)}x`,
  'spaces in the loop': `for f in a b; do echo${sp(5000)}|`,
  'spaces after the loop': `for f in a b; do echo $f > $f.txt; done &&${sp(5000)}|`,
  'backslashes after a stray quote': `echo it' "${'\\w'.repeat(2000)} '`,
  'many quotes after a stray one': `echo it' ${'"\\"'.repeat(2000)} '`,
  'a loop with many lines': `for f in a b; do echo $f > $f${'\n done x'.repeat(2000)}`,
  'the start of a fork bomb, many times': ':(){'.repeat(3000) + ':|:'.repeat(3000),
};
// Shells in shells: each level is judged once, however many ways it's reached.
const wrap = (list, n, end) => { let s = end; for (let i = 0; i < n; i++) s = `${list[i % list.length]} '${s.replace(/'/g, "'\\''")}'`; return s; };
const mixed = ['env bash -c', 'nohup sh -c', 'env -S bash -c', 'nice zsh -c', 'env -C /tmp sh -c', 'exec sh -c'];
Object.assign(slow, {
  'env bash -c, 20 deep': `${'env bash -c '.repeat(20)}ls`,
  'nohup bash -c, 20 deep': `${'nohup bash -c '.repeat(20)}ls`,
  'bash -c, 20 deep, around env': `${'bash -c '.repeat(20)}env`,
  'env -S bash -c, 16 deep': `${'env -S bash -c '.repeat(16)}ls`,
  'env bash -c, 100 deep': `${'env bash -c '.repeat(100)}ls`,
  'many wrappers mixed, 100 deep': `${mixed.join(' ')} `.repeat(17) + 'ls',
  'many wrappers mixed, quoted at each level': wrap(mixed, 9, 'ls'),
  'shells in substitutions': `${'env bash -c "$(nohup sh -c '.repeat(8)}ls`,
});
// Loops in shells in loops: all of them share one limit, else ten items at each level make ten times the work.
const loops = (levels, items, end, shell = 'cmd /c ') => { let s = end; for (let i = 0; i < levels; i++) s = `${shell}for %${'abcdefg'[i]} in (${Array.from({ length: items }, (_, n) => `n${n}`).join(' ')}) do ${s} %${'abcdefg'[i]}`; return s; };
Object.assign(slow, {
  'loops in 3 shells': loops(3, 10, 'del x'),
  'loops in 5 shells': loops(5, 10, 'del x'),
  'long loops in 3 shells': loops(3, 50, 'del x'),
  'loops in 5 shells behind a wrapper': loops(5, 10, 'del x', 'env cmd /c '),
  'loops in loops with one that is misspelled': loops(8, 10, 'move a', '').replace('for %d', 'for d'),
  'loops in shells with a shell that is misspelled': loops(5, 10, 'del x').replace('cmd /c for %b', 'cmd for %b'),
  'one long loop of shells in shells': `for %a in (${'n '.repeat(200)}) do ${'env cmd /c "'.repeat(5)}del %a`,
  'many braces behind an open quote': `cat x" mv ${'{a,b,c,d,e,f,g,h,i,j}'.repeat(7)} *.log`,
  'many loops of shells in a row': Array(20).fill(loops(2, 20, 'del x')).join(' & '),
});
// Ranges, lists, loops and shells, alone and mixed: whatever multiplies comes out of one budget for the whole command.
const Q = (s) => `'${s.replace(/'/g, "'\\''")}'`, BIG = '{1..100000}';
const over = {
  'rm in a large range': `rm ${BIG}/*.txt`, 'unlink in a large range': `unlink ${BIG}/*`, 'trash in a large range': `trash ${BIG}/*`, 'rmdir in a large range': `rmdir ${BIG}/*`,
  'cat in a large range': `cat ${BIG}*`, 'del in a large range': `del ${BIG}*`,
  'rm in three ranges in a row': 'rm {1..90}{1..90}{1..90}/*',
  'rm in a range with a huge number': `rm {1..${'9'.repeat(400)}}/*`,
  'rm in a range in a list': `rm {a,{b,${BIG}}}/*`,
  'rm in many lists': `rm ${'{a,b,c}'.repeat(12)}/*`,
  'large ranges in shells in loops': `for f in a b c; do env sh -c ${Q(`nice bash -c ${Q(`rm $f${BIG}/*; rm ${BIG}{a,b}/*`)}`)}; done`,
  'loops, lists and ranges in shells on Windows': loops(3, 10, `rm ${BIG}{a,b}/*`, 'env cmd /c '),
};
Object.assign(slow, over, {
  'many ranges, each small enough': `rm ${Array.from({ length: 60 }, (_, i) => `d${i}{1..1900}/*`).join(' ')}`,
  'a long loop with a long body': `for %a in (${Array.from({ length: 199 }, (_, n) => `n${n}`).join(' ')}) do del ${'%a '.repeat(4000)}`,
  '500 shells in a row': `${'bash -c '.repeat(500)}ls`,
  '2000 shells in a row': `${'bash -x -c '.repeat(2000)}ls`,
});
const time = (c) => Math.max(...['/Users/ken', 'C:\\Users\\ken'].flatMap((home) => [{}, { cwd: `${home}/Brain`, readOnly: [`${home}/Brain/_raw`] }].map((o) => { const t = performance.now(); classifyCommand(c, home, o); return Math.round(performance.now() - t); })));

// All of them in a process of its own first: a pattern that hangs can't be stopped from inside.
if (process.argv[2] === 'time') {
  for (const [label, c] of Object.entries(slow)) { console.log(label); const ms = time(c); assert.ok(ms < LIMIT, `${label}: ${ms} ms`); }
  // Many stars against one long name that is really there.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-speed-'));
  try {
    fs.mkdirSync(path.join(dir, 'd')); fs.writeFileSync(path.join(dir, 'd', 'a'.repeat(150)), '');
    console.log('many stars against a long name');
    const t = performance.now(), v = classifyCommand(`rm d/${'*a'.repeat(8)}b`, '/Users/ken', { cwd: dir }), ms = performance.now() - t;
    assert.ok(ms < LIMIT, `many stars against a long name: ${Math.round(ms)} ms`);
    assert.equal(v.level, ASK);
    // Too many names to look up one by one, but one of them is a key file, or in a read-only folder.
    fs.mkdirSync(path.join(dir, '7')); fs.writeFileSync(path.join(dir, '7', 'fake.jks'), '');
    for (const c of [`cat ${BIG}/f*`, `cat {1..90}{,a,b}${BIG}/f*`, `cat {x,${BIG}}/f*`]) assert.equal(classifyCommand(c, dir).level, BLOCK, c);
    assert.equal(classifyCommand(`touch ${BIG}/*`, dir, { readOnly: [path.join(dir, '7')] }).level, BLOCK);
    // Separate lookups share one limit. Empty matches isolate the count from file protection.
    for (const [n, want] of [[499, SAFE], [500, SAFE], [501, BLOCK]]) {
      const read = `cat a/{1..500}/f* b/{1..${n}}/f*`;
      assert.equal(classifyCommand(read, dir).level, want, `${500 + n} names across two lookups`);
    }
    // A wildcard directory can skip a link that an explicit range member traverses.
    const links = path.join(dir, 'links');
    fs.mkdirSync(links);
    fs.symlinkSync(path.join(dir, '7'), path.join(links, '7'), 'junction');
    fs.writeFileSync(path.join(dir, '7', 'note.txt'), '');
    assert.equal(classifyCommand('cat links/{1..1001}/f*', dir).level, BLOCK);
    assert.equal(classifyCommand('touch links/{1..1001}/n*', dir, { readOnly: [path.join(dir, '7')] }).level, BLOCK);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  process.exit(0);
}
const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), 'time'], { encoding: 'utf8', timeout: 90_000 });
assert.equal(r.status, 0, `too slow at "${r.stdout?.trim().split('\n').pop()}" ${r.stderr}`);

// What loops, quotes and fork bombs mean is as before.
const fresh = { exists: () => false };
for (const [c, want] of [
  ['for i in 1 2 3; do echo $i > ~/n$i.txt; done', SAFE], ['for i in $(seq 1 5); do echo "n $i" > ~/n${i}.txt; done', SAFE],
  ['mkdir -p ~/out && cd ~/out && for f in a.b c-d; do printf hi > $f.txt; done && ls -la', SAFE],
  ['for i in 1 2; do echo $i > ~/.ssh/k$i; done', BLOCK], ['for i in 1 2; do rm $i; done', ASK], ['for i in 1 2; do echo $(date) > ~/n$i; done', ASK],
  ['for i in $(seq 1 500); do echo $i > ~/n$i.txt; done', ASK], ['for i in *; do echo $i > ~/n.txt; done', ASK],
  ['rm ~/x && for i in 1 2; do echo $i > ~/n$i.txt; done', ASK], ['for i in 1 2; do echo $i > ~/n$i.txt; done && rm x', ASK],
  // With done on a line of its own.
  ['for i in 1 2 3; do\n echo $i > ~/n$i.txt\ndone', SAFE], ['for i in 1 2 3; do echo $i > ~/n$i.txt\n  done && ls', SAFE], ['for i in 1 2 3; do\n rm $i\ndone', ASK], ['for i in 1 2; do\n echo $i > ~/n$i.txt\n rm x\ndone', ASK], ['for i in 1 2; do\n echo $i > ~/n$i.txt\ndone\nrm x', ASK],
  // A line that goes on inside quotes is one word.
  ['bash -c "sudo \\\n ls"', BLOCK], ['bash -c "rm -rf \\\n ~"', BLOCK], ['"rm\\\n" -rf Documents', ASK], ['cat "/Users/ken/a b\\\n/fake.jks"', BLOCK],
  [':(){ :|:& };:', BLOCK], [': ( ) { : | : & } ; :', BLOCK], ['grep "a \\"b\\" c" notes.txt', SAFE],
]) assert.equal(classifyCommand(c, '/Users/ken', fresh).level, want, c);
// What's refused stays refused inside other shells, and one command's answers don't stand in for another's.
for (const w of ['env bash -c', 'nohup bash -c', 'bash -c']) for (const n of [1, 3]) assert.equal(classifyCommand(wrap([w], n, 'sudo ls'), '/Users/ken').level, BLOCK, `${w} x${n}`);
{ const v = classifyCommand(wrap(['env bash -c'], 9, 'sudo ls'), '/Users/ken'); assert.ok(v.level === BLOCK || v.always, 'too deep to check: refused, or asked every time'); }
// However deep, what's refused stays refused, and one command's answers don't stand in for another's.
for (const w of ['env bash -c ', 'nohup bash -c ', 'bash -c env ']) for (const n of [1, 5, 20, 100]) assert.equal(classifyCommand(`${w.repeat(n)}sudo ls`, '/Users/ken').level, BLOCK, `${w}x${n}`);
assert.notEqual(classifyCommand(`${'env bash -c '.repeat(20)}ls`, '/Users/ken').level, SAFE);
assert.equal(classifyCommand("env sh -c 'touch _raw/x'", '/Users/ken', { readOnly: ['/Users/ken/_raw'] }).level, BLOCK);
assert.equal(classifyCommand("env sh -c 'touch _raw/x'", '/Users/ken').level, ASK);
assert.equal(classifyCommand("env sh -c 'cat id_rsa'; cd ~/.ssh && env sh -c 'cat id_rsa'", '/Users/ken').level, BLOCK, 'the same text in another folder');
// Quotes in quotes, read as they're written: main refuses this one, so it stays refused.
assert.equal(classifyCommand(`env sh -c ${Q(`nice sh -c ${Q('rm a && rm a')}; nice sh -c ${Q('rm a && rm a')}`)}`, '/Users/ken').level, BLOCK);
// Past the limit it's asked every time. Within it a loop is still read to its end, also the last of several.
for (const home of ['/Users/ken', 'C:\\Users\\ken']) assert.equal(classifyCommand(loops(5, 10, 'del x'), home).always, true, 'too many to check');
const WIPE = 'rd /s /q C:\\Users\\ken', win = (c) => classifyCommand(c, 'C:\\Users\\ken');
assert.equal(win(`for %a in (1 2) do cmd /c for %b in (1 2) do cmd /c ${WIPE}`).level, BLOCK);
assert.equal(win(`${Array(3).fill(loops(1, 100, 'echo', '')).join(' & ')} & for %a in (C:\\Users\\ken) do r^d /s /q %a`).level, BLOCK, 'the last of several loops');
{ const v = win('for %a in (a.txt b.txt) do cmd /c del %a'); assert.ok(v.level === ASK && !v.always, 'a small loop asks once'); }
for (const [label, c] of Object.entries(over)) for (const home of ['/Users/ken', 'C:\\Users\\ken']) { const v = classifyCommand(c, home); assert.ok(v.level === BLOCK || v.always, `${label}, ${home}: refused, or asked every time`); }
// What's refused stays refused, also after a part that used the budget up.
for (const c of [`rm ${BIG}/*; sudo ls`, `rm ${BIG}/*; rm -rf ~`, `sh -c 'rm ${BIG}/*; sudo ls'`, `${'bash -c '.repeat(500)}sudo ls`]) assert.equal(classifyCommand(c, '/Users/ken').level, BLOCK, c.slice(0, 60));
for (const c of ['rm {1..9}/*.txt', 'rm a.txt', 'rm x/*a*b*c*d.txt']) { const v = classifyCommand(c, '/Users/ken'); assert.ok(v.level === ASK && !v.always, `${c} asks once`); }
console.log('safety speed ok');
