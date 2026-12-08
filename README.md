**Live: https://sjgant80-hub.github.io/kar-sovereign-fallform-reviewer/**

# Fallform Reviewer

A one-page tool for checking a system migration with your own cases. A loan system from 2011 (called LoanDesk here) was rebuilt as a new "re-grown" engine. On the page, a reviewer types in a loan case (age, income, loan amount, term, credit score, monthly debts, years in job, past default) and the decision they expect. The old engine and the re-grown engine both run in the browser, with no server, and the page shows at once:

- **PASS**: both engines agree and match the reviewer's expected decision
- **DIVERGE**: the engines disagree with each other, so the migration is broken for that case
- **BOTH_DIFFER**: the engines agree with each other but not with the reviewer, so the expectation or the rules need a look
- **INVALID**: the case could not be read, and the page says which field is wrong

Cases are kept in the browser and can be exported and imported as text. A "plant a bug" switch shows that the checker really does catch a broken engine.

## Files

- `kernel.mjs`: all the logic as pure functions (no I/O, never throws on bad input, no dependencies)
- `kernel.test.mjs`: tests that pin every rule and every edge, plus a check that `index.html` carries the kernel unchanged
- `mutation-gate.mjs`: breaks the kernel on purpose, one change at a time, and checks the tests catch every break
- `index.html`: the page, with the kernel copied in byte for byte; works with no network once loaded

## Run the tests

```
node --test kernel.test.mjs
node mutation-gate.mjs
```

Needs Node 18 or newer. No install step. The last run: 32 tests pass, and the mutation gate killed 80 of 80 mutants.

## Limits

- Both engines are written from the rule table shown on the page. Nothing connects to a live LoanDesk system or a bank.
- A rule the real 2011 system had but this table lacks cannot be known here. A BOTH_DIFFER result is often how such a rule gets found.
- Agreement on the cases tried is evidence, not proof.
- Whole pounds and whole numbers only; no interest, fees or stress tests.
- Not lending advice and not a credit decision.

## Licence

MIT. See `LICENSE`.

Built by Kar for AI Native Solutions.
