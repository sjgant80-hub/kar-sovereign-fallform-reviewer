import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DECISIONS, FIELDS, RULES, normaliseDecision, parseCase, monthlyPayment, dtiPercent,
  legacyDecide, regrownDecide, reviewCase, summarise, exportCases, importCases, SAMPLE_CASES,
} from './kernel.mjs';

// A case that approves, with every value away from every edge.
const base = () => ({
  applicantAge: 30, annualIncome: 48000, loanAmount: 12000, termMonths: 48,
  creditScore: 720, monthlyDebts: 200, employmentYears: 5, priorDefault: false, expected: 'APPROVE', label: '',
});
const both = (c) => [legacyDecide(c), regrownDecide(c)];
const decide = (c) => {
  const [l, r] = both(c);
  assert.equal(l.decision, r.decision, 'engines must agree');
  assert.deepEqual(l.trace, r.trace, 'engines must give the same reason');
  return l;
};
const raw = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v)]));

test('constants are pinned', () => {
  assert.deepEqual(DECISIONS, ['APPROVE', 'REFER', 'DECLINE']);
  assert.deepEqual(RULES, { minAge: 18, minScore: 500, maxIncomeMultiple: 4, maxDtiPercent: 50, approveScore: 700, approveDtiPercent: 35, approveYears: 2 });
  assert.deepEqual(FIELDS.map((f) => [f.key, f.min, f.max]), [
    ['applicantAge', 0, 130], ['annualIncome', 0, 100000000], ['loanAmount', 1, 100000000], ['termMonths', 1, 600],
    ['creditScore', 300, 850], ['monthlyDebts', 0, 10000000], ['employmentYears', 0, 80],
  ]);
  assert.equal(FIELDS[0].label, 'Applicant age (years)');
});

test('base case approves with the right reason', () => {
  const d = decide(base());
  assert.equal(d.decision, 'APPROVE');
  assert.deepEqual(d.trace, ['score 720, debt-to-income 11%, 5 years in job']);
});

test('payment and debt-to-income arithmetic', () => {
  assert.equal(monthlyPayment({ loanAmount: 1000, termMonths: 3 }), 333);
  assert.equal(monthlyPayment({ loanAmount: 1200, termMonths: 12 }), 100);
  assert.equal(monthlyPayment({ loanAmount: 2000, termMonths: 3 }), 666);
  // (200 + 250) * 1200 / 48000 = 11.25 -> 11
  assert.equal(dtiPercent(base()), 11);
  // (230 + 250) * 1200 / 48000 = 12 exactly; 229 -> 11.975 -> 11 (rounded down)
  assert.equal(dtiPercent({ ...base(), monthlyDebts: 230 }), 12);
  assert.equal(dtiPercent({ ...base(), monthlyDebts: 229 }), 11);
  assert.equal(dtiPercent({ ...base(), annualIncome: 0 }), 9999);
  assert.equal(dtiPercent({ ...base(), annualIncome: 12, loanAmount: 1, termMonths: 1, monthlyDebts: 0 }), 100);
});

test('age boundary: 17 declines, 18 passes', () => {
  const d = decide({ ...base(), applicantAge: 17 });
  assert.equal(d.decision, 'DECLINE');
  assert.deepEqual(d.trace, ['age 17 is under 18']);
  assert.equal(decide({ ...base(), applicantAge: 18 }).decision, 'APPROVE');
});

test('prior default declines', () => {
  const d = decide({ ...base(), priorDefault: true });
  assert.equal(d.decision, 'DECLINE');
  assert.deepEqual(d.trace, ['has a prior default']);
});

test('age is checked before prior default', () => {
  assert.deepEqual(decide({ ...base(), applicantAge: 16, priorDefault: true }).trace, ['age 16 is under 18']);
});

test('score floor: 499 declines, 500 refers', () => {
  const d = decide({ ...base(), creditScore: 499 });
  assert.equal(d.decision, 'DECLINE');
  assert.deepEqual(d.trace, ['score 499 is under 500']);
  const r = decide({ ...base(), creditScore: 500 });
  assert.equal(r.decision, 'REFER');
  assert.deepEqual(r.trace, ['passes the hard checks but not every approve test']);
});

test('default is checked before score', () => {
  assert.deepEqual(decide({ ...base(), priorDefault: true, creditScore: 400 }).trace, ['has a prior default']);
});

test('loan multiple: exactly 4x passes, 4x + 1 declines', () => {
  const ok = { ...base(), annualIncome: 30000, loanAmount: 120000, termMonths: 600, monthlyDebts: 0 };
  assert.equal(decide(ok).decision, 'APPROVE');
  const d = decide({ ...ok, loanAmount: 120001 });
  assert.equal(d.decision, 'DECLINE');
  assert.deepEqual(d.trace, ['loan is more than 4x income']);
});

test('score is checked before loan multiple', () => {
  assert.deepEqual(decide({ ...base(), creditScore: 300, loanAmount: 999999 }).trace, ['score 300 is under 500']);
});

test('debt-to-income ceiling: 50% refers or approves, 51% declines', () => {
  // income 24000 -> monthly 2000; payment 250; debts 750 -> 1000/2000 = 50%
  const at = { ...base(), annualIncome: 24000, loanAmount: 12000, termMonths: 48, monthlyDebts: 750 };
  assert.equal(dtiPercent(at), 50);
  assert.equal(decide(at).decision, 'REFER');
  const over = { ...at, monthlyDebts: 770 };
  assert.equal(dtiPercent(over), 51);
  const d = decide(over);
  assert.equal(d.decision, 'DECLINE');
  assert.deepEqual(d.trace, ['debt-to-income 51% is over 50%']);
});

test('loan multiple is checked before debt-to-income', () => {
  assert.deepEqual(decide({ ...base(), annualIncome: 0 }).trace, ['loan is more than 4x income']);
});

test('approve score: 699 refers, 700 approves', () => {
  assert.equal(decide({ ...base(), creditScore: 699 }).decision, 'REFER');
  assert.equal(decide({ ...base(), creditScore: 700 }).decision, 'APPROVE');
});

test('approve debt-to-income: 35% approves, 36% refers', () => {
  // income 24000 -> monthly 2000; payment 250; debts 450 -> 700 -> 35%
  const at = { ...base(), annualIncome: 24000, monthlyDebts: 450 };
  assert.equal(dtiPercent(at), 35);
  assert.equal(decide(at).decision, 'APPROVE');
  const over = { ...at, monthlyDebts: 470 };
  assert.equal(dtiPercent(over), 36);
  assert.equal(decide(over).decision, 'REFER');
});

test('approve years: 1 refers, 2 approves', () => {
  assert.equal(decide({ ...base(), employmentYears: 1 }).decision, 'REFER');
  const d = decide({ ...base(), employmentYears: 2 });
  assert.equal(d.decision, 'APPROVE');
  assert.deepEqual(d.trace, ['score 720, debt-to-income 11%, 2 years in job']);
});

test('engines return null decision for missing case', () => {
  for (const bad of [null, undefined, 5, 'x']) {
    assert.deepEqual(legacyDecide(bad), { decision: null, trace: ['no case'] });
    assert.deepEqual(regrownDecide(bad), { decision: null, trace: ['no case'] });
  }
});

test('normaliseDecision', () => {
  assert.equal(normaliseDecision(' approve '), 'APPROVE');
  assert.equal(normaliseDecision('Refer'), 'REFER');
  assert.equal(normaliseDecision('DECLINE'), 'DECLINE');
  assert.equal(normaliseDecision('maybe'), null);
  assert.equal(normaliseDecision(3), null);
});

test('parseCase reads form strings', () => {
  const p = parseCase({ ...raw(base()), annualIncome: ' 48,000 ', label: '  my case  ' });
  assert.equal(p.ok, true);
  assert.deepEqual(p.errors, []);
  assert.deepEqual(p.case, { ...base(), label: 'my case' });
  assert.equal(parseCase(base()).ok, true);
});

test('parseCase booleans', () => {
  for (const [v, want] of [['yes', true], ['Y', true], ['true', true], ['1', true], [true, true], ['no', false], ['n', false], ['false', false], ['0', false], [false, false]]) {
    assert.equal(parseCase({ ...raw(base()), priorDefault: v }).case.priorDefault, want, String(v));
  }
  const p = parseCase({ ...raw(base()), priorDefault: 'perhaps' });
  assert.equal(p.ok, false);
  assert.equal(p.case, null);
  assert.deepEqual(p.errors, ['Prior default: must be yes or no']);
  assert.deepEqual(parseCase({ ...raw(base()), priorDefault: 1 }).errors, ['Prior default: must be yes or no']);
});

test('parseCase rejects non-whole numbers and out-of-range', () => {
  assert.deepEqual(parseCase({ ...raw(base()), applicantAge: '30.5' }).errors, ['Applicant age (years): must be a whole number']);
  assert.deepEqual(parseCase({ ...base(), applicantAge: 30.5 }).errors, ['Applicant age (years): must be a whole number']);
  assert.deepEqual(parseCase({ ...raw(base()), applicantAge: 'abc' }).errors, ['Applicant age (years): must be a whole number']);
  assert.deepEqual(parseCase({ ...raw(base()), applicantAge: null }).errors, ['Applicant age (years): must be a whole number']);
  assert.deepEqual(parseCase({ ...raw(base()), termMonths: '0' }).errors, ['Term (months): must be between 1 and 600']);
  assert.equal(parseCase({ ...raw(base()), termMonths: '1' }).ok, true);
  assert.equal(parseCase({ ...raw(base()), termMonths: '600' }).ok, true);
  assert.equal(parseCase({ ...raw(base()), termMonths: '601' }).ok, false);
  assert.equal(parseCase({ ...raw(base()), creditScore: '299' }).ok, false);
  assert.equal(parseCase({ ...raw(base()), creditScore: '300' }).ok, true);
  assert.equal(parseCase({ ...raw(base()), creditScore: '850' }).ok, true);
  assert.equal(parseCase({ ...raw(base()), creditScore: '851' }).ok, false);
  assert.equal(parseCase({ ...raw(base()), annualIncome: '-1' }).ok, false);
  assert.equal(parseCase({ ...raw(base()), annualIncome: '0' }).ok, true);
});

test('parseCase expected decision and label', () => {
  assert.deepEqual(parseCase({ ...raw(base()), expected: 'yes' }).errors, ['Expected decision: must be APPROVE, REFER or DECLINE']);
  assert.equal(parseCase({ ...raw(base()), label: 'x'.repeat(200) }).case.label.length, 80);
  assert.equal(parseCase({ ...raw(base()), label: 7 }).case.label, '');
});

test('parseCase never throws on garbage', () => {
  for (const g of [null, undefined, 0, '', [], 'abc', { applicantAge: {} }, Object.create(null)]) {
    const p = parseCase(g);
    assert.equal(p.ok, false);
    assert.equal(p.errors.length, 9);
  }
});

test('reviewCase PASS', () => {
  const r = reviewCase(raw(base()));
  assert.equal(r.verdict, 'PASS');
  assert.equal(r.enginesAgree, true);
  assert.equal(r.legacyMatches, true);
  assert.equal(r.regrownMatches, true);
  assert.equal(r.dti, 11);
  assert.equal(r.payment, 250);
  assert.equal(r.legacy.decision, 'APPROVE');
  assert.equal(r.regrown.decision, 'APPROVE');
});

test('reviewCase BOTH_DIFFER when reviewer expects otherwise', () => {
  const r = reviewCase({ ...raw(base()), expected: 'DECLINE' });
  assert.equal(r.verdict, 'BOTH_DIFFER');
  assert.equal(r.enginesAgree, true);
  assert.equal(r.legacyMatches, false);
  assert.equal(r.regrownMatches, false);
});

test('reviewCase INVALID carries errors', () => {
  const r = reviewCase({});
  assert.equal(r.verdict, 'INVALID');
  assert.equal(r.errors.length, 9);
  assert.equal(r.case, null);
  assert.equal(reviewCase(null).verdict, 'INVALID');
});

test('engines agree across a sweep of edge values', () => {
  let n = 0;
  for (const applicantAge of [17, 18])
    for (const priorDefault of [false, true])
      for (const creditScore of [300, 499, 500, 699, 700, 850])
        for (const annualIncome of [0, 12000, 24000, 30000])
          for (const loanAmount of [1, 12000, 120000, 120001])
            for (const monthlyDebts of [0, 450, 470, 750, 770])
              for (const employmentYears of [1, 2])
                for (const termMonths of [1, 48, 600]) {
                  const c = { applicantAge, priorDefault, creditScore, annualIncome, loanAmount, monthlyDebts, employmentYears, termMonths };
                  decide(c);
                  n++;
                }
  assert.ok(n > 5000);
});

test('summarise counts and equivalence', () => {
  const rs = [{ verdict: 'PASS' }, { verdict: 'PASS' }, { verdict: 'BOTH_DIFFER' }, { verdict: 'INVALID' }, null];
  assert.deepEqual(summarise(rs), { total: 5, pass: 2, diverge: 0, bothDiffer: 1, invalid: 2, equivalent: true });
  assert.equal(summarise([...rs, { verdict: 'DIVERGE' }]).diverge, 1);
  assert.equal(summarise([...rs, { verdict: 'DIVERGE' }]).equivalent, false);
  assert.equal(summarise([{ verdict: 'INVALID' }]).equivalent, false);
  assert.equal(summarise([{ verdict: 'BOTH_DIFFER' }]).equivalent, true);
  assert.deepEqual(summarise('nope'), { total: 0, pass: 0, diverge: 0, bothDiffer: 0, invalid: 0, equivalent: false });
  assert.equal(summarise([]).equivalent, false);
});

test('export and import round-trip', () => {
  const text = exportCases(SAMPLE_CASES);
  const back = importCases(text);
  assert.equal(back.ok, true);
  assert.equal(back.error, '');
  assert.deepEqual(back.cases, SAMPLE_CASES);
  assert.equal(exportCases('x'), '[]');
  const loop = []; const o = {}; o.self = o; loop.push(o);
  assert.equal(exportCases(loop), '[]');
});

test('import rejects bad input without throwing', () => {
  assert.deepEqual(importCases('{"a":1}'), { ok: false, cases: [], error: 'expected a list of cases' });
  assert.deepEqual(importCases('not json'), { ok: false, cases: [], error: 'not valid JSON' });
  assert.deepEqual(importCases(42), { ok: false, cases: [], error: 'not text or too large' });
  assert.equal(importCases('x'.repeat(2000001)).error, 'not text or too large');
  assert.equal(importCases('x'.repeat(2000000)).error, 'not valid JSON');
  assert.deepEqual(importCases('[1, null, [], {"a":1}]').cases, [{ a: 1 }]);
  const many = JSON.stringify(Array.from({ length: 5001 }, () => ({})));
  assert.equal(importCases(many).cases.length, 5000);
});

test('reviewCase DIVERGE when a broken engine is plugged in', () => {
  const broken = () => ({ decision: 'REFER', trace: ['broken'] });
  const r = reviewCase(raw(base()), { regrown: broken });
  assert.equal(r.verdict, 'DIVERGE');
  assert.equal(r.enginesAgree, false);
  assert.equal(r.legacyMatches, true);
  assert.equal(r.regrownMatches, false);
  const r2 = reviewCase(raw(base()), { legacy: broken });
  assert.equal(r2.verdict, 'DIVERGE');
  assert.equal(r2.legacyMatches, false);
  assert.equal(r2.regrownMatches, true);
  assert.equal(reviewCase(raw(base()), { legacy: 'x', regrown: 5 }).verdict, 'PASS');
  assert.equal(reviewCase(raw(base()), 'junk').verdict, 'PASS');
  assert.equal(reviewCase(raw(base()), null).verdict, 'PASS');
  const throws = () => { throw new Error('boom'); };
  const r3 = reviewCase(raw(base()), { legacy: throws });
  assert.equal(r3.verdict, 'INVALID');
  assert.deepEqual(r3.errors, ['unreadable case']);
});

test('index.html carries the kernel byte for byte', async () => {
  const { readFileSync } = await import('node:fs');
  const k = readFileSync(new URL('./kernel.mjs', import.meta.url), 'utf8');
  const h = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
  assert.ok(h.includes(k), 'index.html must contain kernel.mjs unchanged');
});

test('sample cases all pass', () => {
  assert.equal(SAMPLE_CASES.length, 3);
  for (const s of SAMPLE_CASES) assert.equal(reviewCase(s).verdict, 'PASS', s.label);
});
