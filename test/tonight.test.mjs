import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('the evening signal says whether GitHub took it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nbs-')), work = path.join(dir, 'work'), origin = path.join(dir, 'origin.git');
  const git = (...a) => execFileSync('git', a, { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const scrape = () => { const r = spawnSync('node', ['reader/tonight.mjs', 'scrape'], { cwd: work, encoding: 'utf8', env: { ...process.env, NB_WAIT: '2' } }); return [r.status, r.stdout.trim()]; };
  try {
    for (const d of ['reader', 'engine']) fs.cpSync(d, path.join(work, d), { recursive: true });
    execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin]);
    git('init', '-q', '-b', 'main'); git('add', '-A'); git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x');
    git('remote', 'add', 'origin', origin); git('push', '-q', 'origin', 'main');
    // nobody is listening
    const [bad, said] = scrape();
    assert.equal(bad, 1); assert.match(said, /^Not started\..*claude\/scrape-\d{12}/);
    assert.match(git('ls-remote', '--heads', 'origin'), /claude\/scrape-\d{12}/);
    // and what readings.yml does with such a branch
    fs.writeFileSync(path.join(origin, 'hooks', 'post-receive'), '#!/bin/sh\nwhile read a b ref; do case "$ref" in refs/heads/claude/scrape-*) git update-ref -d "$ref";; esac; done\n', { mode: 0o755 });
    git('push', '-q', 'origin', '--delete', git('ls-remote', '--heads', 'origin').match(/claude\/scrape-\d+/)[0]);
    const [ok, good] = scrape();
    assert.equal(ok, 0); assert.match(good, /^Started\./);
    assert.equal(git('ls-remote', '--heads', 'origin').split('\n').length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
