import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const yaml = readFileSync(new URL('../.github/workflows/agent-review-loop.yml', import.meta.url), 'utf8');
const logic = yaml.split('// Pilot outcome logic (also exercised by the model-free contract tests).\n')[1]
  .split('            // End pilot outcome logic.')[0];
const chooseOutcome = Function(logic + '\nreturn chooseOutcome;')();
const review = (verdict, head = 'head', result = 'success') => ({ result, outputs: { verdict, 'head-sha': head } });

test('an early cross-vendor pass at the current head and green checks is ready', () => {
  assert.deepEqual(chooseOutcome({'review-1': review('pass')}, 'head', ['success']), {
    ready: true, round: 1, reason: 'Cross-vendor review passed; GitHub checks are green.'
  });
});
test('no checks is not reported as CI passed', () => {
  assert.match(chooseOutcome({'review-1': review('pass')}, 'head', []).reason, /no PR checks/);
});
test('a failing check, a pending check or unavailable status cannot pass', () => {
  for (const status of ['failure', 'pending', 'unavailable']) {
    assert.equal(chooseOutcome({'review-1': review('pass')}, 'head', [status]).ready, false);
  }
});
test('a stale pass never applies to the new head', () => {
  assert.equal(chooseOutcome({'review-2': review('pass','old')}, 'new', ['success']).ready, false);
});
test('fourth review can pass but a fourth repair cannot start', () => {
  const previous = {'review-1':review('fix'),'review-2':review('fix'),'review-3':review('fix')};
  assert.equal(chooseOutcome({...previous,'review-4':review('pass')}, 'head', []).ready, true);
  const stopped = chooseOutcome({...previous,'review-4':review('fix')}, 'head', []);
  assert.equal(stopped.ready, false); assert.equal(stopped.round, 4); assert.match(stopped.reason, /capped/);
  assert.equal((yaml.match(/^  review-\d:$/gm) || []).length, 4);
  assert.equal((yaml.match(/^  fix-\d:$/gm) || []).length, 3);
  assert.doesNotMatch(yaml, /^  (fix-4|review-5):$/m);
});
test('human verdict, skipped and failed jobs fail closed', () => {
  for (const jobs of [{},{'review-1':review('human')},{'review-1':review('pass','head','failure')}]) {
    assert.equal(chooseOutcome(jobs, 'head', []).ready, false);
  }
});
test('every fix requires an actionable review and every later review needs its fix', () => {
  for (let i=1; i<=3; i++) {
    assert.match(yaml,new RegExp('fix-'+i+':\\s+needs: \\[review-'+i+'\\]\\s+if: needs.review-'+i+"\\.outputs\\.verdict == 'fix'"));
    assert.match(yaml,new RegExp('review-'+(i+1)+':\\s+needs: \\[fix-'+i+'\\]\\s+if: needs.fix-'+i+"\\.outputs\\.verdict == 'fixed'"));
  }
  assert.match(yaml,/needs: \[review-1, fix-1, review-2, fix-2, review-3, fix-3, review-4\]/);
});
test('worker guards accept the exact Closes line written by live draft creation', () => {
  const worker = readFileSync(new URL('../.github/workflows/agent-cycle-job.yml', import.meta.url), 'utf8');
  const parent = readFileSync(new URL('../.github/workflows/agent-dispatch.yml', import.meta.url), 'utf8');
  assert.ok(parent.includes('Closes #${issue_number}.'));
  assert.equal(worker.match(/\[\.\]\?\$'/g)?.length, 2);
  const closes = new RegExp('^Closes #114[.]?$', 'im');
  assert.equal(closes.test('Closes #114.\n\nWorked by an app.'), true);
  assert.equal(closes.test('Closes #1149.\n'), false);
});
test('legacy issue callers do not statically inherit new permissions', () => {
  const parent = readFileSync(new URL('../.github/workflows/agent-dispatch.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(parent, /uses: .*agent-(cycle-job|review-loop)\.yml/);
  assert.doesNotMatch(parent, /^\s*(checks|statuses|issues|pull-requests): read$/m);
  assert.match(yaml, /needs-human-review/);
  assert.doesNotMatch(yaml, /markPullRequestReadyForReview|mergePullRequest/);
});

test('publisher uses the live GraphQL branchName input and the expected head', () => {
  const worker = readFileSync(new URL('../.github/workflows/agent-cycle-job.yml', import.meta.url), 'utf8');
  assert.match(worker, /branchName: BRANCH/);
  assert.match(worker, /expectedHeadOid: HEAD/);
  assert.doesNotMatch(worker, /refName:/);
});

test('Claude gets the enforced result schema and edits can name only files present in the PR', () => {
  const worker = readFileSync(new URL('../.github/workflows/agent-cycle-job.yml', import.meta.url), 'utf8');
  assert.ok(worker.includes('--json-schema'));
  assert.ok(worker.includes('.structured_output | objects'));
  assert.ok(worker.includes('enum: data.files.map(file => file.path)'));
  assert.ok(worker.includes('!approved.has(edit.path)'));
});

test('standard caller defaults to review; the hosted gate honors draft-only', () => {
  const caller = readFileSync(new URL('../workflow-templates/agent-dispatch.yml', import.meta.url), 'utf8');
  const dispatch = readFileSync(new URL('../.github/workflows/agent-dispatch.yml', import.meta.url), 'utf8');
  assert.match(caller, /^\s+cross-vendor-review: true$/m);
  assert.doesNotMatch(caller, /'agent-review-loop'/);
  assert.match(dispatch, /cross-vendor-review:\n[^\n]*\n\s+type: boolean\n\s+default: false/);
  const logic = dispatch.match(/const reviewEnabled = [\s\S]+?;/)?.[0];
  assert.ok(logic);
  const shouldReview = Function(logic + '\nreturn reviewEnabled;')();
  for (const lane of ['claude-sub', 'codex-sub']) {
    assert.equal(shouldReview('true', lane, [], []), true);
    assert.equal(shouldReview('true', lane, ['agent-draft-only'], []), false);
    assert.equal(shouldReview('true', lane, [], ['agent-draft-only']), false);
    assert.equal(shouldReview('true', lane, ['agent-review-loop', 'agent-draft-only'], []), false);
    assert.equal(shouldReview('false', lane, [], []), false);
  }
  for (const lane of ['noop', 'ollama', 'claude-api', 'codex-api']) {
    assert.equal(shouldReview('true', lane, [], []), false);
  }
});
