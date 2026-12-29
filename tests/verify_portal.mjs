import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const root = new URL('../', import.meta.url);
const read = file => readFileSync(new URL(file, root), 'utf8').replaceAll('\r\n', '\n');
const files = readdirSync(root, { withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => entry.name);

// Original policy bodies at d50bcceeea, with LF endings and outer whitespace removed.
const pages = {
  'index.html': { label: 'Home', heading: 'Agent Control' },
  'privacy.html': {
    label: 'Privacy Policy', heading: 'Privacy Policy',
    sha256: '46ca2e2d1cd1a5bde2bb61e07f4c713fe97b1a664aea48b9fea7b4ab86ab4390',
  },
  'terms.html': {
    label: 'Terms of Use', heading: 'Terms of Use',
    sha256: 'a556b43dd6c253de2414293662b2a03e13ff8f5c33ee742595642a873d337636',
  },
};

// These static pages have quoted attributes and no scripts or generated markup.
function attrs(tag) {
  return Object.fromEntries([...tag.matchAll(/\s([\w-]+)\s*=\s*(["'])(.*?)\2/g)]
    .map(([, name, , value]) => [name, value]));
}

function one(html, pattern) {
  const matches = [...html.matchAll(pattern)];
  assert.equal(matches.length, 1, 'Expected exactly one ' + pattern);
  return matches[0][1].trim();
}

for (const [file, page] of Object.entries(pages)) {
  const html = read(file).replace(/<!--[\s\S]*?-->/g, '');
  test(file + ' has English page metadata and matching link previews', () => {
    const head = one(html, /<head>([\s\S]*?)<\/head>/g);
    const title = one(head, /<title>([^<]+)<\/title>/g);
    assert.equal(attrs(html.match(/<html\b[^>]*>/)[0]).lang, 'en');
    assert.ok(title.includes('Agent Control'));
    const tags = head.match(/<meta\b[^>]*>/g).map(attrs);
    function meta(key, value) {
      const found = tags.filter(tag => tag[key] === value);
      assert.equal(found.length, 1, value);
      assert.ok(found[0].content?.trim(), value);
      return found[0].content.trim();
    }
    const viewport = meta('name', 'viewport');
    assert.match(viewport, /\bwidth\s*=\s*device-width\b/);
    assert.match(viewport, /\binitial-scale\s*=\s*1(?:\.0+)?\s*(?:,|$)/);
    const description = meta('name', 'description');
    assert.equal(meta('property', 'og:title'), title);
    assert.equal(meta('property', 'og:description'), description);
    assert.match(head, /<link rel="stylesheet" href="portal\.css">/);
  });

  test(file + ' links to each page, marks the current page and resolves local links', () => {
    const nav = one(html, /<nav aria-label="Site navigation">([\s\S]*?)<\/nav>/g);
    const links = [...nav.matchAll(/<a\b([^>]*)>([^<]+)<\/a>/g)].map(([, tag, label]) => {
      const link = attrs(tag);
      return [link.href, label.trim(), link['aria-current']];
    });
    assert.deepEqual(links, Object.entries(pages).map(([name, item]) =>
      [name, item.label, name === file ? 'page' : undefined]));

    for (const tag of html.match(/<(?:a|link)\b[^>]*>/g)) {
      const href = attrs(tag).href?.trim();
      assert.ok(href, tag);
      if (/^(https:|mailto:)/i.test(href)) continue;
      const url = new URL(href, 'https://example.invalid/site/' + file);
      assert.equal(url.origin, 'https://example.invalid', href);
      assert.ok(url.pathname.startsWith('/site/'), href);
      const target = decodeURIComponent(url.pathname.slice('/site/'.length)) || 'index.html';
      assert.ok(files.includes(target), 'Missing local file or incorrect case: ' + href);
      if (url.hash) {
        const ids = (read(target).match(/<[\w-]+\b[^>]*>/g) ?? []).map(tag => attrs(tag).id);
        assert.ok(ids.includes(decodeURIComponent(url.hash.slice(1))), 'Missing anchor: ' + href);
      }
    }
  });

  test(file + ' has one main landmark containing the original heading and copy', () => {
    const main = one(html, /<main\b[^>]*>([\s\S]*?)<\/main>/g);
    assert.equal(one(main, /<h1>([^<]+)<\/h1>/g), page.heading);
    if (page.sha256) {
      assert.equal(createHash('sha256').update(main).digest('hex'), page.sha256,
        'Original content or link changed. Check the approved text before changing the digest.');
    } else {
      assert.ok(main.includes('href="https://github.com/williamjiamin/agentctrl-legal"'));
    }
  });
}
