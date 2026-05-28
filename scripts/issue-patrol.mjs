#!/usr/bin/env node

import { execSync } from 'child_process';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { homedir } from 'os';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const STATE_FILE = join(__dirname, '..', '.issue-patrol-state.json');
const WORKSPACE = process.env.WORKSPACE_PATH || join(homedir(), '.openclaw', 'workspace-main');
const BIN = process.env.OPENCODE_BIN || (() => {
  try { return execSync('which openclaw').toString().trim(); } catch { return 'openclaw'; }
})();
const TOKEN = process.env.OPENCLAW_GATEWAY_TOKEN || '';

const REPO = 'hakizajr3-glitch/oc-ui';

function loadState() {
  if (!existsSync(STATE_FILE)) return { lastCheckedIssue: null, handledIssues: {} };
  return JSON.parse(readFileSync(STATE_FILE, 'utf-8'));
}

function saveState(state) {
  const dir = dirname(STATE_FILE);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function run(cmd, opts = {}) {
  return execSync(cmd, { ...opts, encoding: 'utf-8', timeout: 120000 }).trim();
}

function fetchJSON(cmd) {
  const raw = run(cmd, { maxBuffer: 10 * 1024 * 1024 });
  return JSON.parse(raw);
}

function isBugIssue(issue) {
  const labels = (issue.labels || []).map(l => typeof l === 'string' ? l : l.name);
  const title = (issue.title || '').toLowerCase();
  const body = (issue.body || '').toLowerCase();
  const combined = title + ' ' + body;

  if (labels.includes('bug') || labels.includes('bug-fix')) return true;
  if (labels.includes('question') || labels.includes('feature') || labels.includes('enhancement')) return false;

  const bugKeywords = ['bug', 'error', 'crash', 'broken', 'fail', 'wrong', 'incorrect', 'not working', 'issue'];
  return bugKeywords.some(k => combined.includes(k));
}

function attemptFix(issue) {
  const { number, title, body, html_url } = issue;
  const prompt = `Fix the following issue in the oc-ui repository:

## Issue #${number}: ${title}

${body || '(no description)'}

Instructions:
1. Analyze the codebase to understand the problem
2. Make the minimal fix required
3. Verify the fix (run typecheck and build)
4. Output a summary of what was changed`;

  console.log(`[issue-patrol] Issue #${number}: Sending to agent...`);

  const agentCmd = `${BIN} gateway call chat.send --params '${JSON.stringify({
    sessionKey: 'agent:main:opencode',
    idempotencyKey: `issue-${number}-${Date.now()}`,
    message: prompt,
    attachments: []
  })}' --token ${TOKEN} --json`;

  let result;
  try {
    result = fetchJSON(agentCmd);
    console.log(`[issue-patrol] Issue #${number}: Agent response:`, JSON.stringify(result).slice(0, 300));
  } catch (e) {
    console.error(`[issue-patrol] Issue #${number}: Agent call failed:`, e.message);
    return null;
  }

  return result;
}

function gitCommitAndPush(branchName, issueNumber) {
  try {
    const status = run('git status --porcelain', { cwd: ROOT });
    if (!status) {
      console.log(`[issue-patrol] Issue #${issueNumber}: No changes to commit.`);
      return false;
    }

    run(`git checkout -b ${branchName}`, { cwd: ROOT });
    run('git add -A', { cwd: ROOT });
    run(`git commit -m "Auto-fix for issue #${issueNumber}"`, { cwd: ROOT });
    run(`git push origin ${branchName}`, { cwd: ROOT });
    console.log(`[issue-patrol] Issue #${issueNumber}: Pushed branch ${branchName}`);
    return true;
  } catch (e) {
    run('git checkout main', { cwd: ROOT });
    console.error(`[issue-patrol] Issue #${issueNumber}: Git error:`, e.message);
    return false;
  }
}

function postComment(issueNumber, body) {
  try {
    run(`gh issue comment ${issueNumber} --repo ${REPO} --body '${body.replace(/'/g, "'\\''")}'`);
    console.log(`[issue-patrol] Issue #${issueNumber}: Comment posted.`);
  } catch (e) {
    console.error(`[issue-patrol] Issue #${issueNumber}: Failed to post comment:`, e.message);
  }
}

function createPR(issueNumber, branchName) {
  try {
    const url = run(
      `gh pr create --repo ${REPO} --base main --head ${branchName} ` +
      `--title "Fix: Auto-fix for issue #${issueNumber}" ` +
      `--body "Automated fix for issue #${issueNumber}.\n\nCloses #${issueNumber}."`,
      { cwd: ROOT }
    );
    console.log(`[issue-patrol] Issue #${issueNumber}: PR created: ${url}`);
    return url;
  } catch (e) {
    console.error(`[issue-patrol] Issue #${issueNumber}: PR creation failed:`, e.message);
    return null;
  }
}

function patrol() {
  console.log(`[issue-patrol] Starting patrol at ${new Date().toISOString()}`);
  const state = loadState();

  let issues;
  try {
    issues = fetchJSON(`gh issue list --repo ${REPO} --state open --json number,title,body,labels,createdAt,html_url --limit 20`);
  } catch (e) {
    console.error('[issue-patrol] Failed to fetch issues:', e.message);
    return;
  }

  if (!issues || issues.length === 0) {
    console.log('[issue-patrol] No open issues found.');
    return;
  }

  for (const issue of issues) {
    const num = issue.number;
    if (state.handledIssues[num]) continue;
    if (!isBugIssue(issue)) {
      state.handledIssues[num] = { skipped: true, reason: 'Not a bug', at: new Date().toISOString() };
      saveState(state);
      continue;
    }

    console.log(`[issue-patrol] Processing issue #${num}: ${issue.title}`);

    run('git fetch origin main', { cwd: ROOT });
    run('git checkout main', { cwd: ROOT });
    run('git reset --hard origin/main', { cwd: ROOT });

    postComment(num, `🤖 **Issue Patrol** is analyzing this issue and attempting a fix...`);

    const result = attemptFix(issue);
    if (!result) {
      postComment(num, `🤖 **Issue Patrol** attempted to analyze this issue but encountered an error. A maintainer should review manually.`);
      state.handledIssues[num] = { skipped: true, reason: 'Agent error', at: new Date().toISOString() };
      saveState(state);
      continue;
    }

    const branchName = `auto-fix/issue-${num}-${Date.now().toString(36)}`;
    const committed = gitCommitAndPush(branchName, num);

    if (committed) {
      const prUrl = createPR(num, branchName);
      if (prUrl) {
        postComment(num, `🤖 **Issue Patrol** attempted a fix and created a pull request:\n\n${prUrl}\n\nA maintainer should review before merging.`);
      } else {
        postComment(num, `🤖 **Issue Patrol** made changes and pushed them to \`${branchName}\`. A maintainer should review and create a PR.`);
      }
    } else {
      postComment(num, `🤖 **Issue Patrol** analyzed this issue but could not produce a fix. A maintainer should review manually.`);
    }

    state.handledIssues[num] = { handled: true, at: new Date().toISOString(), branch: committed ? branchName : null };
    state.lastCheckedIssue = num;
    saveState(state);

    run('git checkout main', { cwd: ROOT });
  }

  console.log(`[issue-patrol] Patrol complete at ${new Date().toISOString()}`);
}

import { homedir } from 'os';
patrol();
