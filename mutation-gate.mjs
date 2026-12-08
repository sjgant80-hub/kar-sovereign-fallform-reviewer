// mutation-gate.mjs - breaks kernel.mjs on purpose, one change at a time,
// and checks the tests catch every break. Run: node mutation-gate.mjs
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const src = readFileSync(new URL('./kernel.mjs', import.meta.url), 'utf8');
const tests = readFileSync(new URL('./kernel.test.mjs', import.meta.url), 'utf8')
  .replace("from './kernel.mjs'", "from './.mutant-kernel.mjs'");

const swaps = [
  [' < ', ' <= '], [' <= ', ' < '], [' > ', ' >= '], [' >= ', ' > '],
  [' === ', ' !== '], ['minAge: 18', 'minAge: 17'], ['minScore: 500', 'minScore: 501'],
  ['maxIncomeMultiple: 4', 'maxIncomeMultiple: 5'], ['maxDtiPercent: 50', 'maxDtiPercent: 51'],
  ['approveScore: 700', 'approveScore: 701'], ['approveDtiPercent: 35', 'approveDtiPercent: 36'],
  ['approveYears: 2', 'approveYears: 3'], ['Math.floor', 'Math.round'], ['* 1200', '* 1000'],
  ["'DECLINE', trace", "'REFER', trace"], ["then: 'DECLINE'", "then: 'REFER'"],
  ["then: 'APPROVE'", "then: 'REFER'"], ['&&', '||'], ['.slice(0, 80)', '.slice(0, 81)'],
  ['.slice(0, 5000)', '.slice(0, 5001)'], ['s.pass += 1', 's.pass += 0'], ['s.diverge === 0', 's.diverge >= 0'],
];

const mutants = [];
for (const [from, to] of swaps) {
  let at = src.indexOf(from);
  while (at !== -1) {
    mutants.push({ from, to, at, code: src.slice(0, at) + to + src.slice(at + from.length) });
    at = src.indexOf(from, at + 1);
  }
}

const testFile = new URL('./.mutant-kernel.test.mjs', import.meta.url);
const kernelFile = new URL('./.mutant-kernel.mjs', import.meta.url);
writeFileSync(testFile, tests);
let killed = 0;
const survivors = [];
for (const m of mutants) {
  writeFileSync(kernelFile, m.code);
  const r = spawnSync(process.execPath, ['--test', testFile.pathname.replace(/^\/([A-Za-z]:)/, '$1')], { encoding: 'utf8' });
  if (r.status !== 0) killed++;
  else survivors.push(`line ${src.slice(0, m.at).split('\n').length}: "${m.from}" -> "${m.to}"`);
}
unlinkSync(testFile);
unlinkSync(kernelFile);
console.log(`mutants: ${mutants.length}, killed: ${killed}, survived: ${survivors.length}`);
for (const s of survivors) console.log('  SURVIVED ' + s);
process.exit(survivors.length ? 1 : 0);
