const { execSync } = require('node:child_process');
const { constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { isDeepStrictEqual } = require('node:util');

const headers = require('./security-headers.json');

/** Each host reads its headers from its own file in the published directory. */
const headerFiles = {
  cloudflare: {
    name: '_headers',
    contents: ['/*', ...Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`)].join('\n') + '\n',
  },
  azure: {
    name: 'staticwebapp.config.json',
    contents: JSON.stringify({ globalHeaders: headers }, null, 2) + '\n',
  },
};

/** Add security headers unless the project already has its own rules. */
function addSecurityHeaders(provider, root) {
  const { name, contents } = headerFiles[provider];
  const path = join(root, 'public', name);
  if (existsSync(path)) {
    return `Kept your existing public/${name}. Compare it with hosting/security-headers.json.`;
  }
  mkdirSync(join(root, 'public'), { recursive: true });
  writeFileSync(path, contents, { flag: 'wx' });
  return `Added security headers in public/${name}. Allow any third-party services your site uses there.`;
}

/** Select one provider in a client checkout. Only cloudflare --provision may publish. */
function setup(provider, root, run = execSync, ...options) {
  const provision = provider === 'cloudflare' && options.length === 1 && options[0] === '--provision';
  if (!['cloudflare', 'azure'].includes(provider) || (options.length && !provision)) {
    throw new Error('Choose one host: node hosting/setup.cjs cloudflare or node hosting/setup.cjs azure');
  }
  const local = { cwd: root, encoding: 'utf8' };
  const repo = JSON.parse(run('gh api "repos/{owner}/{repo}" --jq "{name,id,is_template,fork}"', {
    ...local, env: { ...process.env, GH_REPO: '' },
  }));
  if (repo.is_template !== false || repo.fork !== false || !Number.isSafeInteger(repo.id) ||
      repo.id < 1 || !repo.name) {
    throw new Error('Run setup in a client repository, not a template or fork.');
  }

  const workflows = join(root, '.github', 'workflows');
  const hasDeploy = existsSync(workflows) && readdirSync(workflows).some(file =>
    /\.ya?ml$/i.test(file) &&
    /azure\/static-web-apps-deploy@|cloudflare\/wrangler-action@/i.test(readFileSync(join(workflows, file), 'utf8'))
  );
  const path = join(root, 'wrangler.jsonc');
  if (hasDeploy || (!provision && existsSync(path)) ||
      ['wrangler.json', 'wrangler.toml'].some(file => existsSync(join(root, file)))) {
    throw new Error('Hosting is already configured. Review existing deployments before changing providers.');
  }

  if (provider === 'azure') {
    mkdirSync(workflows, { recursive: true });
    copyFileSync(join(__dirname, 'azure.yml'), join(workflows, 'azure-static-web-apps.yml'), constants.COPYFILE_EXCL);
    return `Azure workflow added. Configure AZURE_STATIC_WEB_APPS_API_TOKEN before pushing. ${addSecurityHeaders(provider, root)}`;
  }

  const slug = repo.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28).replace(/^-|-$/g, '');
  const name = `${slug || 'site'}-${repo.id}`;
  const assets = { directory: './public' };
  const config = {
    name,
    compatibility_date: '2026-01-01',
    workers_dev: true,
    env: { dev: { assets, previews: {} }, prod: { assets } },
  };
  if (!provision) {
    writeFileSync(path, JSON.stringify(config, null, 2) + '\n', { flag: 'wx' });
    return `Created wrangler.jsonc for ${name}-dev (develop) and ${name}-prod (main). Follow the README to provision and connect both Workers. ${addSecurityHeaders(provider, root)}`;
  }

  if (!existsSync(path) || !isDeepStrictEqual(JSON.parse(readFileSync(path, 'utf8')), config)) {
    throw new Error('wrangler.jsonc must match the generated configuration for this repository.');
  }
  // The initial deploy uses one checkout for both Workers. Never seed prod with develop-only files.
  if (run('git status --porcelain --ignored -- public wrangler.jsonc', local) ||
      run('git diff --name-only origin/main -- public wrangler.jsonc', local) ||
      run('git diff --name-only origin/develop -- public wrangler.jsonc', local)) {
    throw new Error('First deploy requires clean public and wrangler.jsonc matching origin/main and origin/develop.');
  }
  for (const env of ['dev', 'prod']) {
    run(`npx --yes wrangler@4.173.1 deploy --config wrangler.jsonc --env ${env}`, { cwd: root, stdio: 'inherit' });
  }
  return `Deployed ${name}-dev and ${name}-prod. Connect each Worker to GitHub in Cloudflare Builds.`;
}

module.exports = { setup };

if (require.main === module) {
  try {
    console.log(setup(process.argv[2], join(__dirname, '..'), execSync, ...process.argv.slice(3)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
