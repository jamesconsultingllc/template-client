const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { test } = require('node:test');
const { setup } = require('./setup.cjs');

function github(overrides = {}) {
  return command => {
    assert.match(command, /^gh api /);
    return JSON.stringify({ name: 'My.Client_app', id: 12345, is_template: false, fork: false, ...overrides });
  };
}

function project(t) {
  const dir = mkdtempSync(join(tmpdir(), 'client-hosting-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('Cloudflare sets up two Workers with native dev previews and no GitHub workflow', t => {
  const dir = project(t);
  setup('cloudflare', dir, github());
  const config = JSON.parse(readFileSync(join(dir, 'wrangler.jsonc')));
  assert.equal(config.name, 'my-client-app-12345');
  assert.deepEqual(Object.keys(config.env).sort(), ['dev', 'prod']);
  assert.deepEqual(config.env.dev.previews, {});
  assert.equal(config.env.prod.previews, undefined);
  assert.equal(config.env.prod.assets.directory, './public');
  assert.deepEqual(config.env.dev.assets, config.env.prod.assets);
  assert.equal(existsSync(join(dir, '.github', 'workflows')), false);
});

test('explicit provisioning deploys both matching branches, stopping on the first failure', t => {
  const dir = project(t);
  setup('cloudflare', dir, github());
  const commands = [];
  const run = command => {
    if (command.startsWith('gh ')) return github()(command);
    if (command.startsWith('git ')) return '';
    commands.push(command);
  };
  setup('cloudflare', dir, run, '--provision');
  assert.equal(commands.length, 2);
  assert.match(commands[0], /wrangler@[\d.]+ deploy --config wrangler\.jsonc --env dev$/);
  assert.match(commands[1], /wrangler@[\d.]+ deploy --config wrangler\.jsonc --env prod$/);
  const failed = command => {
    if (command.includes('--env dev')) throw new Error('dev failed');
    return run(command);
  };
  assert.throws(() => setup('cloudflare', dir, failed, '--provision'), /dev failed/);
  assert.equal(commands.length, 2);
});

test('provisioning rejects local differences, wrong Worker names and unsupported options', t => {
  const dir = project(t);
  setup('cloudflare', dir, github());
  const changed = command => command.startsWith('git ') ? 'public/index.html' : github()(command);
  assert.throws(() => setup('cloudflare', dir, changed, '--provision'), /main.*develop/);
  assert.throws(() => setup('cloudflare', dir, github({ id: 777 }), '--provision'), /match/);
  assert.throws(() => setup('azure', dir, github(), '--provision'), /cloudflare/);
});

test('the CLI refuses mixed live and dry-run flags before contacting a provider', () => {
  const result = spawnSync(process.execPath, [join(__dirname, 'setup.cjs'), 'cloudflare', '--provision', '--dry-run'], {
    encoding: 'utf8', env: { ...process.env, PATH: '' },
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Choose one host/);
});

test('long or punctuation-only repository names remain valid and distinct', t => {
  for (const name of ['..._' + 'A'.repeat(90), '___']) {
    const names = [1234567890, 1234567891].map(id => {
      const dir = project(t);
      setup('cloudflare', dir, github({ name, id }));
      const config = JSON.parse(readFileSync(join(dir, 'wrangler.jsonc')));
      assert.match(`${config.name}-prod`, /^[a-z0-9][a-z0-9-]{0,62}$/);
      return config.name;
    });
    assert.notEqual(names[0], names[1]);
  }
});

test('Azure installs only its workflow and prevents adding Cloudflare on top', t => {
  const dir = project(t);
  setup('azure', dir, github());
  const workflow = join(dir, '.github', 'workflows', 'azure-static-web-apps.yml');
  assert.equal(readFileSync(workflow, 'utf8'), readFileSync(join(__dirname, 'azure.yml'), 'utf8'));
  assert.throws(() => setup('cloudflare', dir, github()), /already/);
  assert.equal(existsSync(join(dir, 'wrangler.jsonc')), false);
});

test('each host gets the shared security headers in the only file it reads', t => {
  const headers = JSON.parse(readFileSync(join(__dirname, 'security-headers.json'), 'utf8'));
  const cloudflare = project(t);
  setup('cloudflare', cloudflare, github());
  const [path, ...lines] = readFileSync(join(cloudflare, 'public', '_headers'), 'utf8').trimEnd().split('\n');
  assert.equal(path, '/*');
  assert.deepEqual(lines, Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`));
  assert.equal(existsSync(join(cloudflare, 'public', 'staticwebapp.config.json')), false);

  const azure = project(t);
  setup('azure', azure, github());
  const config = JSON.parse(readFileSync(join(azure, 'public', 'staticwebapp.config.json'), 'utf8'));
  assert.deepEqual(config, { globalHeaders: headers });
  assert.equal(existsSync(join(azure, 'public', '_headers')), false);
});

test('the Content Security Policy blocks inline code, other origins and framing', () => {
  const headers = JSON.parse(readFileSync(join(__dirname, 'security-headers.json'), 'utf8'));
  const policy = headers['Content-Security-Policy'];
  assert.match(policy, /^default-src 'none'; script-src 'self'; style-src 'self';/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.doesNotMatch(policy, /unsafe-|\*|https?:/);
});

test('existing security headers are kept and reported for review', t => {
  for (const [provider, file] of [['cloudflare', '_headers'], ['azure', 'staticwebapp.config.json']]) {
    const dir = project(t);
    mkdirSync(join(dir, 'public'));
    const path = join(dir, 'public', file);
    writeFileSync(path, 'existing rules');
    assert.match(setup(provider, dir, github()), new RegExp(`Kept your existing public/${file}`));
    assert.equal(readFileSync(path, 'utf8'), 'existing rules');
  }
});

test('unconfigured, fork, template and unverifiable targets cannot activate hosting', t => {
  const dir = project(t);
  assert.throws(() => setup('other', dir, github()), /cloudflare.*azure/);
  for (const change of [{ is_template: true }, { fork: true }, { id: undefined }]) {
    assert.throws(() => setup('cloudflare', dir, github(change)), /repository/);
  }
  assert.equal(existsSync(join(dir, 'wrangler.jsonc')), false);
});

test('existing project settings are not overwritten or mixed with Azure', t => {
  const dir = project(t);
  const config = join(dir, 'wrangler.toml');
  writeFileSync(config, 'name = "existing"');
  for (const provider of ['cloudflare', 'azure']) {
    assert.throws(() => setup(provider, dir, github()), /already/);
  }
  assert.equal(readFileSync(config, 'utf8'), 'name = "existing"');
  assert.equal(existsSync(join(dir, '.github')), false);
});

test('existing Azure workflows block activation, unrelated CI and client files survive', t => {
  const dir = project(t);
  const workflows = join(dir, '.github', 'workflows');
  mkdirSync(workflows, { recursive: true });
  writeFileSync(join(workflows, 'ci.yml'), 'name: unit tests');
  writeFileSync(join(dir, 'README.md'), 'Client instructions');
  setup('cloudflare', dir, github());
  assert.equal(readFileSync(join(dir, 'README.md'), 'utf8'), 'Client instructions');
  assert.equal(readFileSync(join(workflows, 'ci.yml'), 'utf8'), 'name: unit tests');

  const existing = project(t);
  const other = join(existing, '.github', 'workflows');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'custom.yaml'), '- uses: Azure/static-web-apps-deploy@v1');
  assert.throws(() => setup('azure', existing, github()), /already/);
});

test('the static starter has one heading and a keyboard skip link to main', () => {
  const html = readFileSync(join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title>[^<]+<\/title>/);
  assert.equal(html.match(/<h1>/g)?.length, 1);
  const skip = html.match(/<a href="#([^"]+)">Skip to main content<\/a>/);
  assert.ok(skip && html.includes(`<main id="${skip[1]}" tabindex="-1">`));
});
