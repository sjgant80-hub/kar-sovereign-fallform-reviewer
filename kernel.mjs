// kernel.mjs - Fallform Reviewer kernel.
// Pure functions only: no I/O, no network, never throws on bad input.
// Two engines decide the same LoanDesk 2011 style loan case:
//   legacyDecide  - the old engine, written as nested if/else, the way it was in 2011.
//   regrownDecide - the re-grown engine, written as an ordered rule table.
// A reviewer adds their own case (inputs + the decision they expect) and
// reviewCase says whether each engine matches the expectation and each other.

export const DECISIONS = Object.freeze(['APPROVE', 'REFER', 'DECLINE']);

export const FIELDS = Object.freeze([
  { key: 'applicantAge', label: 'Applicant age (years)', min: 0, max: 130 },
  { key: 'annualIncome', label: 'Annual income (whole pounds)', min: 0, max: 100000000 },
  { key: 'loanAmount', label: 'Loan amount (whole pounds)', min: 1, max: 100000000 },
  { key: 'termMonths', label: 'Term (months)', min: 1, max: 600 },
  { key: 'creditScore', label: 'Credit score (300-850)', min: 300, max: 850 },
  { key: 'monthlyDebts', label: 'Existing monthly debt payments (whole pounds)', min: 0, max: 10000000 },
  { key: 'employmentYears', label: 'Years in current job', min: 0, max: 80 },
]);

// Thresholds both engines must honour. Kept in one place so the page can show them.
export const RULES = Object.freeze({
  minAge: 18,
  minScore: 500,
  maxIncomeMultiple: 4,
  maxDtiPercent: 50,
  approveScore: 700,
  approveDtiPercent: 35,
  approveYears: 2,
});

function toInt(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : NaN;
  if (typeof v !== 'string') return NaN;
  const s = v.trim().replace(/,/g, '');
  if (!/^-?\d+$/.test(s)) return NaN;
  return Number(s);
}

function toBool(v) {
  if (v === true || v === false) return v;
  if (typeof v !== 'string') return null;
  const s = v.trim().toLowerCase();
  if (s === 'yes' || s === 'true' || s === 'y' || s === '1') return true;
  if (s === 'no' || s === 'false' || s === 'n' || s === '0') return false;
  return null;
}

export function normaliseDecision(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim().toUpperCase();
  return DECISIONS.includes(s) ? s : null;
}

// parseCase(raw) -> { ok, case, errors }
// raw is a plain object of strings or numbers (from the form or from JSON).
export function parseCase(raw) {
  const errors = [];
  const out = {};
  const src = raw && typeof raw === 'object' ? raw : {};
  for (const f of FIELDS) {
    const n = toInt(src[f.key]);
    if (Number.isNaN(n)) errors.push(`${f.label}: must be a whole number`);
    else if (n < f.min || n > f.max) errors.push(`${f.label}: must be between ${f.min} and ${f.max}`);
    else out[f.key] = n;
  }
  const d = toBool(src.priorDefault);
  if (d === null) errors.push('Prior default: must be yes or no');
  else out.priorDefault = d;
  const exp = normaliseDecision(src.expected);
  if (exp === null) errors.push('Expected decision: must be APPROVE, REFER or DECLINE');
  else out.expected = exp;
  const label = typeof src.label === 'string' ? src.label.trim().slice(0, 80) : '';
  out.label = label;
  if (errors.length) return { ok: false, case: null, errors };
  return { ok: true, case: out, errors: [] };
}

// Monthly repayment the 2011 system used: flat, no interest, rounded down.
export function monthlyPayment(c) {
  return Math.floor(c.loanAmount / c.termMonths);
}

// Debt-to-income as a whole percent, rounded down. Income 0 -> 9999 (always too high).
export function dtiPercent(c) {
  const monthlyIncome = c.annualIncome / 12;
  if (monthlyIncome <= 0) return 9999;
  return Math.floor(((c.monthlyDebts + monthlyPayment(c)) * 1200) / c.annualIncome);
}

// ---------- The old engine (2011 shape: nested branches) ----------
export function legacyDecide(c) {
  const trace = [];
  if (!c || typeof c !== 'object') return { decision: null, trace: ['no case'] };
  if (c.applicantAge < RULES.minAge) {
    trace.push(`age ${c.applicantAge} is under ${RULES.minAge}`);
    return { decision: 'DECLINE', trace };
  }
  if (c.priorDefault) {
    trace.push('has a prior default');
    return { decision: 'DECLINE', trace };
  } else {
    if (c.creditScore < RULES.minScore) {
      trace.push(`score ${c.creditScore} is under ${RULES.minScore}`);
      return { decision: 'DECLINE', trace };
    }
    if (c.loanAmount > c.annualIncome * RULES.maxIncomeMultiple) {
      trace.push(`loan is more than ${RULES.maxIncomeMultiple}x income`);
      return { decision: 'DECLINE', trace };
    }
    const dti = dtiPercent(c);
    if (dti > RULES.maxDtiPercent) {
      trace.push(`debt-to-income ${dti}% is over ${RULES.maxDtiPercent}%`);
      return { decision: 'DECLINE', trace };
    }
    if (c.creditScore >= RULES.approveScore) {
      if (dti <= RULES.approveDtiPercent) {
        if (c.employmentYears >= RULES.approveYears) {
          trace.push(`score ${c.creditScore}, debt-to-income ${dti}%, ${c.employmentYears} years in job`);
          return { decision: 'APPROVE', trace };
        }
      }
    }
    trace.push('passes the hard checks but not every approve test');
    return { decision: 'REFER', trace };
  }
}

// ---------- The re-grown engine (rule table, first match wins) ----------
const REGROWN_TABLE = Object.freeze([
  { when: (c) => c.applicantAge < RULES.minAge, then: 'DECLINE', why: (c) => `age ${c.applicantAge} is under ${RULES.minAge}` },
  { when: (c) => c.priorDefault === true, then: 'DECLINE', why: () => 'has a prior default' },
  { when: (c) => c.creditScore < RULES.minScore, then: 'DECLINE', why: (c) => `score ${c.creditScore} is under ${RULES.minScore}` },
  { when: (c) => c.loanAmount > c.annualIncome * RULES.maxIncomeMultiple, then: 'DECLINE', why: () => `loan is more than ${RULES.maxIncomeMultiple}x income` },
  { when: (c) => dtiPercent(c) > RULES.maxDtiPercent, then: 'DECLINE', why: (c) => `debt-to-income ${dtiPercent(c)}% is over ${RULES.maxDtiPercent}%` },
  {
    when: (c) => c.creditScore >= RULES.approveScore && dtiPercent(c) <= RULES.approveDtiPercent && c.employmentYears >= RULES.approveYears,
    then: 'APPROVE',
    why: (c) => `score ${c.creditScore}, debt-to-income ${dtiPercent(c)}%, ${c.employmentYears} years in job`,
  },
  { when: () => true, then: 'REFER', why: () => 'passes the hard checks but not every approve test' },
]);

export function regrownDecide(c) {
  if (!c || typeof c !== 'object') return { decision: null, trace: ['no case'] };
  for (const rule of REGROWN_TABLE) {
    if (rule.when(c)) return { decision: rule.then, trace: [rule.why(c)] };
  }
  return { decision: null, trace: ['no rule matched'] };
}

// reviewCase(raw) -> the full verdict for one reviewer case.
// verdict: 'PASS'     both engines give the expected decision
//          'DIVERGE'  the two engines disagree with each other (migration broken)
//          'BOTH_DIFFER' engines agree with each other but not with the reviewer
//          'INVALID'  the case could not be read
// engines is optional: { legacy, regrown } functions, so a deliberately broken
// engine can be plugged in to prove a divergence is caught.
export function reviewCase(raw, engines) {
  try {
    const eng = engines && typeof engines === 'object' ? engines : {};
    const runLegacy = typeof eng.legacy === 'function' ? eng.legacy : legacyDecide;
    const runRegrown = typeof eng.regrown === 'function' ? eng.regrown : regrownDecide;
    const p = parseCase(raw);
    if (!p.ok) return { verdict: 'INVALID', errors: p.errors, case: null, legacy: null, regrown: null };
    const c = p.case;
    const legacy = runLegacy(c);
    const regrown = runRegrown(c);
    const enginesAgree = legacy.decision === regrown.decision;
    const legacyMatches = legacy.decision === c.expected;
    const regrownMatches = regrown.decision === c.expected;
    let verdict;
    if (!enginesAgree) verdict = 'DIVERGE';
    else if (legacyMatches) verdict = 'PASS';
    else verdict = 'BOTH_DIFFER';
    return { verdict, errors: [], case: c, legacy, regrown, enginesAgree, legacyMatches, regrownMatches, dti: dtiPercent(c), payment: monthlyPayment(c) };
  } catch (e) {
    return { verdict: 'INVALID', errors: ['unreadable case'], case: null, legacy: null, regrown: null };
  }
}

// summarise(list of reviewCase results) -> counts and the equivalence verdict.
export function summarise(results) {
  const s = { total: 0, pass: 0, diverge: 0, bothDiffer: 0, invalid: 0, equivalent: false };
  if (!Array.isArray(results)) return s;
  for (const r of results) {
    const v = r && typeof r === 'object' ? r.verdict : 'INVALID';
    s.total += 1;
    if (v === 'PASS') s.pass += 1;
    else if (v === 'DIVERGE') s.diverge += 1;
    else if (v === 'BOTH_DIFFER') s.bothDiffer += 1;
    else s.invalid += 1;
  }
  s.equivalent = s.total - s.invalid > 0 && s.diverge === 0;
  return s;
}

// Saving and loading a reviewer's cases as JSON text. Never throws.
export function exportCases(cases) {
  try {
    return JSON.stringify(Array.isArray(cases) ? cases : [], null, 2);
  } catch (e) {
    return '[]';
  }
}

export function importCases(text) {
  try {
    if (typeof text !== 'string' || text.length > 2000000) return { ok: false, cases: [], error: 'not text or too large' };
    const v = JSON.parse(text);
    if (!Array.isArray(v)) return { ok: false, cases: [], error: 'expected a list of cases' };
    const cases = v.filter((x) => x && typeof x === 'object' && !Array.isArray(x)).slice(0, 5000);
    return { ok: true, cases, error: '' };
  } catch (e) {
    return { ok: false, cases: [], error: 'not valid JSON' };
  }
}

// Starter cases so the page shows something on first open.
export const SAMPLE_CASES = Object.freeze([
  { label: 'Steady earner', applicantAge: '34', annualIncome: '42000', loanAmount: '12000', termMonths: '48', creditScore: '720', monthlyDebts: '300', employmentYears: '5', priorDefault: 'no', expected: 'APPROVE' },
  { label: 'Thin job history', applicantAge: '23', annualIncome: '26000', loanAmount: '5000', termMonths: '36', creditScore: '710', monthlyDebts: '100', employmentYears: '1', priorDefault: 'no', expected: 'REFER' },
  { label: 'Prior default', applicantAge: '45', annualIncome: '60000', loanAmount: '10000', termMonths: '60', creditScore: '780', monthlyDebts: '200', employmentYears: '10', priorDefault: 'yes', expected: 'DECLINE' },
]);
