// Repeats a run of GitHub Actions that failed only because GitHub had no runner for it: node repeat.js <id of the run>. It
// stays with the run until it is through, and after "Version" with the release that started. Never for a failed test.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// Attempts in all. GitHub looks for a runner for about 15 minutes in each.
const LIMIT = 8;
const NO_RUNNER_RE = /^The job was not acquired by Runner/;

// A question again when GitHub did not answer: over hours that happens.
export const patient = (ask, sleep, tries = 5) => async (...args) => {
  for (let i = 1; ; i += 1) {
    try {
      return await ask(...args);
    } catch (e) {
      if (i === tries) throw e;
      await sleep(i * 15_000);
    }
  }
};

// api: a GET below the repository; rerun: the failed jobs of a run again. Resolves with whether all went well.
export async function repeat({ id, api, rerun, sleep, log }) {
  const look = () => api(`actions/runs/${id}`);

  async function hadNoRunner(run) {
    const { jobs } = await api(`actions/runs/${id}/attempts/${run.run_attempt}/jobs?per_page=100`);
    const bad = jobs.filter((j) => !['success', 'skipped', 'neutral'].includes(j.conclusion));
    for (const j of bad) {
      if (j.conclusion !== 'cancelled' || j.steps.length || !(await api(`check-runs/${j.id}/annotations`)).some((a) => NO_RUNNER_RE.test(a.message))) return false;
    }
    return bad.length > 0;
  }

  let run = await look();
  for (;;) {
    for (; run.status !== 'completed'; run = await look()) await sleep(60_000);
    log(`${run.name} ${id}, attempt ${run.run_attempt}: ${run.conclusion}`);
    if (run.conclusion === 'success') break;
    if (!(await hadNoRunner(run))) return false;
    if (run.run_attempt >= LIMIT) {
      log(`No runner in ${LIMIT} attempts. Repeat it by hand later.`);
      return false;
    }
    try {
      await rerun(id);
    } catch (e) {
      // Someone else was first.
      log(e.message);
    }
    const before = run.run_attempt;
    for (let i = 0; run.run_attempt === before; i += 1) {
      if (i === 12) return false;
      await sleep(10_000);
      run = await look();
    }
  }
  if (run.name !== 'Version') return true;
  const { workflow_runs: started } = await api(`actions/workflows/release.yml/runs?event=workflow_dispatch&head_sha=${run.head_sha}`);
  return started.length ? repeat({ id: started[0].id, api, rerun, sleep, log }) : true;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const gh = (...args) => execFileSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 1 << 26 });
  const at = (path) => `repos/${process.env.GITHUB_REPOSITORY}/${path}`;
  const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
  process.exitCode = await repeat({
    id: Number(process.argv[2]), api: patient(async (path) => JSON.parse(gh(at(path))), sleep), rerun: async (id) => gh('--method', 'POST', at(`actions/runs/${id}/rerun-failed-jobs`)),
    sleep, log: console.log,
  }) ? 0 : 1;
}
