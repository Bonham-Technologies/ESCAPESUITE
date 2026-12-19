/**
 * A docs page's how-to video under the hosted Content-Security-Policy
 * (ESCSUITE-641). The policy is derived from the built pages: a hub page that
 * carries a video from the project's `docs-videos-v<N>` releases adds exactly
 * the two release sources to the hub's `media-src`, and nothing else changes;
 * any other off-site media source, or a release video outside the hub, fails
 * the build. The read-backs (`buildOutputProblems`, `verify-vercel-output.mjs`)
 * and the intranet build check the same.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  HOSTED_CSP_EXTRA,
  RELEASE_VIDEO_EXTRA,
  buildOutputProblems,
  hostedCsp,
  hostedCspPolicies,
  releaseVideoSources,
  writeBuildOutput,
} from './hosted-csp.mjs';
import { releaseVideoProblems } from './intranet-build.mjs';
import {
  MAX_RELEASE_VIDEO_BYTES,
  RELEASE_VIDEO_ASSET_HOST,
  RELEASE_VIDEO_DOWNLOAD,
  RELEASE_VIDEO_SOURCES,
  isReleaseVideoUrl,
} from './release-videos.mjs';
import { serverConfigs, serverPlans } from './server-headers.mjs';
import { vercelOutputProblems } from './verify-vercel-output.mjs';

const VIDEO = `${RELEASE_VIDEO_DOWNLOAD}docs-videos-v1/artist-add-text.webm`;
const vercelConfig = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));

const player = (src = VIDEO) =>
  `<figure><video controls preload="none" poster="/docs-media/a/poster.webp" src="${src}">` +
  '<track kind="captions" default srclang="en" label="English" src="/docs-media/a/captions.vtt"></video></figure>';

/** A small built site: the hub (with a docs page), CRAFT and ARTIST, each with one inline script. */
function fixtureDist({ docs = '<p>Steps.</p>', craft = '' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'escsuite-641-'));
  const page = (path, body, script) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), `<!doctype html><html><head><script>${script}</script></head><body>${body}</body></html>`);
  };
  page('index.html', '<h1>Hub</h1>', 'register("plan")');
  page('404.html', '<h1>Not found</h1>', 'register("plan")');
  page('docs/editing/index.html', docs, 'register("plan")');
  page('craft/index.html', craft, 'register("craft")');
  page('artist/index.html', '', 'register("artist")');
  return dir;
}

function withDist(options, run) {
  const dir = fixtureDist(options);
  try {
    return run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const byName = (policies) => Object.fromEntries(policies.map((p) => [p.name, p]));

test('the release sources are the download path and its asset host, and only WebM files on docs-videos-v1 and up count', () => {
  assert.deepEqual(RELEASE_VIDEO_SOURCES, [
    'https://github.com/Bonham-Technologies/ESCAPESUITE/releases/download/',
    'https://release-assets.githubusercontent.com',
  ]);
  assert.deepEqual(RELEASE_VIDEO_EXTRA, { 'media-src': RELEASE_VIDEO_SOURCES });
  assert.equal(RELEASE_VIDEO_ASSET_HOST, RELEASE_VIDEO_SOURCES[1]);
  assert.equal(MAX_RELEASE_VIDEO_BYTES, 8388608);
  assert.ok(isReleaseVideoUrl(VIDEO));
  assert.ok(isReleaseVideoUrl(`${RELEASE_VIDEO_DOWNLOAD}docs-videos-v12/x-2.webm`));
  for (const url of [
    `${RELEASE_VIDEO_DOWNLOAD}docs-videos-v0/x.webm`,
    `${RELEASE_VIDEO_DOWNLOAD}docs-videos-v01/x.webm`,
    `${RELEASE_VIDEO_DOWNLOAD}v2.24.0/x.webm`,
    `${RELEASE_VIDEO_DOWNLOAD}docs-videos-v1/x.mp4`,
    `${RELEASE_VIDEO_DOWNLOAD}docs-videos-v1/X.webm`,
    `${RELEASE_VIDEO_DOWNLOAD}docs-videos-v1/../x.webm`,
    `${RELEASE_VIDEO_DOWNLOAD}docs-videos-v1/x.webm?x=1`,
    'https://github.com/other/ESCAPESUITE/releases/download/docs-videos-v1/x.webm',
    `http://github.com/Bonham-Technologies/ESCAPESUITE/releases/download/docs-videos-v1/x.webm`,
    `${RELEASE_VIDEO_ASSET_HOST}/x.webm`,
    null,
  ]) {
    assert.ok(!isReleaseVideoUrl(url), String(url));
  }
});

test('releaseVideoSources finds the release videos of media elements, outside scripts', () => {
  assert.deepEqual(releaseVideoSources('<p>No video.</p>'), []);
  assert.deepEqual(releaseVideoSources(player()), [VIDEO]);
  assert.deepEqual(releaseVideoSources(`<VIDEO SRC='${VIDEO}'></VIDEO><audio src=${VIDEO}></audio>`), [VIDEO, VIDEO]);
  assert.deepEqual(releaseVideoSources(`<video><source src="${VIDEO}" type="video/webm"></video>`), [VIDEO]);
  assert.deepEqual(releaseVideoSources('<video src="blob:x"></video><video src="/own.webm"></video><video></video>'), []);
  // A script that only mentions a video is code, not a page element; its text is skipped.
  assert.deepEqual(releaseVideoSources(`<script>const v = '<video src="https://cdn.example.com/x.webm">'</script>`), []);
  assert.deepEqual(releaseVideoSources(`<script type="module">x()</script>${player()}`), [VIDEO]);
  // A data-src or a link is not a media src.
  assert.deepEqual(releaseVideoSources('<video data-src="https://cdn.example.com/x.webm"></video><a href="https://cdn.example.com/x.webm">x</a>'), []);
});

test('releaseVideoSources refuses any other off-site media source, however it is written', () => {
  for (const src of [
    'https://cdn.example.com/x.webm',
    'HTTPS://cdn.example.com/x.webm',
    'http://cdn.example.com/x.webm',
    '//cdn.example.com/x.webm',
    '/\\cdn.example.com/x.webm',
    'https&#58;//cdn.example.com/x.webm',
    `${RELEASE_VIDEO_DOWNLOAD}docs-videos-v0/x.webm`,
    `${RELEASE_VIDEO_ASSET_HOST}/x.webm`,
  ]) {
    assert.throws(() => releaseVideoSources(`<video src="${src}"></video>`, 'docs/x/index.html'), /docs\/x\/index\.html: a <video> loads .* not a how-to video/, src);
  }
  assert.throws(() => releaseVideoSources('<video><track src="https://cdn.example.com/c.vtt"></video>'), /a <track> loads/);
  assert.throws(() => releaseVideoSources('<audio src="https://cdn.example.com/x.ogg"></audio>'), /a <audio> loads/);
});

test('with no video, every policy is exactly what it was', () => {
  withDist({}, (dir) => {
    for (const { name, hashes, releaseVideos, policy } of hostedCspPolicies(dir)) {
      assert.deepEqual(releaseVideos, []);
      assert.equal(policy, hostedCsp(hashes, HOSTED_CSP_EXTRA[name]), name);
      assert.ok(!policy.includes('github'), name);
    }
    assert.match(byName(hostedCspPolicies(dir)).hub.policy, / media-src 'self' blob:; frame-ancestors/);
  });
});

test("a hub page with a release video adds exactly the two sources to the hub's media-src", () => {
  const before = withDist({}, (dir) => byName(hostedCspPolicies(dir)));
  withDist({ docs: player() }, (dir) => {
    const after = byName(hostedCspPolicies(dir));
    assert.deepEqual(after.hub.releaseVideos, [VIDEO]);
    assert.equal(
      after.hub.policy,
      before.hub.policy.replace(
        "media-src 'self' blob:;",
        `media-src 'self' blob: ${RELEASE_VIDEO_DOWNLOAD} ${RELEASE_VIDEO_ASSET_HOST};`
      )
    );
    assert.equal(after.craft.policy, before.craft.policy);
    assert.equal(after.artist.policy, before.artist.policy);
  });
});

test('a release video in a CRAFT or ARTIST page fails the policy', () => {
  withDist({ craft: player() }, (dir) => {
    assert.throws(() => hostedCspPolicies(dir), /a craft page carries a how-to video .*only the docs pages may/);
  });
});

test('a page with an off-site video fails the policy, naming the page', () => {
  withDist({ docs: player('https://cdn.example.com/x.webm') }, (dir) => {
    assert.throws(() => hostedCspPolicies(dir), /docs\/editing\/index\.html: a <video> loads https:\/\/cdn\.example\.com\/x\.webm/);
  });
});

test('the build output with a video reads back clean, and the read-backs catch a missing or extra source', () => {
  withDist({ docs: player() }, (dist) => {
    const out = mkdtempSync(join(tmpdir(), 'escsuite-641-out-'));
    try {
      writeBuildOutput(dist, out);
      assert.deepEqual(buildOutputProblems(out), []);
      assert.deepEqual(vercelOutputProblems(out), []);
      const configPath = join(out, 'config.json');
      const written = readFileSync(configPath, 'utf8');

      // The hub route without the asset host: the redirected request would be refused.
      writeFileSync(configPath, written.replace(` ${RELEASE_VIDEO_ASSET_HOST};`, ';'));
      for (const problems of [buildOutputProblems(out), vercelOutputProblems(out)]) {
        assert.ok(
          problems.some((p) => p === `/docs/editing/index.html carries a how-to video, but ^/(?!craft/|artist/).*$'s media-src lacks ${RELEASE_VIDEO_ASSET_HOST}`),
          problems.join('\n')
        );
      }

      // The sources on CRAFT's route, which serves no video.
      const craftWide = written.replace(/("\^\/craft\/\.\*\$"[\s\S]*?media-src 'self' blob:)/, `$1 ${RELEASE_VIDEO_DOWNLOAD}`);
      assert.notEqual(craftWide, written);
      writeFileSync(configPath, craftWide);
      for (const problems of [buildOutputProblems(out), vercelOutputProblems(out)]) {
        assert.ok(problems.some((p) => p === `^/craft/.*$: media-src allows ${RELEASE_VIDEO_DOWNLOAD}, but no page it serves carries a how-to video`), problems.join('\n'));
      }

      // The sources in a wider directive than media-src.
      writeFileSync(configPath, written.replace("connect-src 'self'", `connect-src 'self' ${RELEASE_VIDEO_ASSET_HOST}`));
      assert.ok(buildOutputProblems(out).some((p) => p.endsWith(`connect-src allows ${RELEASE_VIDEO_ASSET_HOST}; a how-to video needs it in media-src alone`)));

      // A page changed after the policy was written to load from another host.
      writeFileSync(configPath, written);
      const page = join(out, 'static', 'docs', 'editing', 'index.html');
      writeFileSync(page, readFileSync(page, 'utf8').replace(VIDEO, 'https://cdn.example.com/x.webm'));
      assert.ok(buildOutputProblems(out).some((p) => /a <video> loads https:\/\/cdn\.example\.com/.test(p)));
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

test('the build output without a video still reads back clean, with no release source anywhere', () => {
  withDist({}, (dist) => {
    const out = mkdtempSync(join(tmpdir(), 'escsuite-641-out-'));
    try {
      writeBuildOutput(dist, out);
      assert.deepEqual(buildOutputProblems(out), []);
      const config = readFileSync(join(out, 'config.json'), 'utf8');
      assert.ok(!config.includes('github'));
      // The sources on the hub's route with no page that needs them.
      writeFileSync(join(out, 'config.json'), config.replace(/(\^\/\(\?!craft[\s\S]*?media-src 'self' blob:)/, `$1 ${RELEASE_VIDEO_ASSET_HOST}`));
      assert.ok(buildOutputProblems(out).some((p) => p.endsWith(`media-src allows ${RELEASE_VIDEO_ASSET_HOST}, but no page it serves carries a how-to video`)));
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

test('the intranet server configs are unchanged by a build without a video, and follow the hub policy with one', () => {
  const plain = withDist({}, (dir) => serverConfigs(serverPlans(vercelConfig, dir)));
  const again = withDist({}, (dir) => serverConfigs(serverPlans(vercelConfig, dir)));
  assert.deepEqual(plain, again);
  for (const text of Object.values(plain)) assert.ok(!text.includes('github'));
  const withVideo = withDist({ docs: player() }, (dir) => serverConfigs(serverPlans(vercelConfig, dir)));
  for (const text of Object.values(withVideo)) assert.ok(text.includes(RELEASE_VIDEO_ASSET_HOST));
});

test('the intranet build refuses a page that carries a release video', () => {
  withDist({}, (dir) => assert.deepEqual(releaseVideoProblems(dir), []));
  withDist({ docs: player() }, (dir) => {
    assert.deepEqual(releaseVideoProblems(dir), [`docs/editing/index.html carries the how-to video ${VIDEO}`]);
  });
});
