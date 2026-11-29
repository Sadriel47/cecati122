import test from 'node:test';
import assert from 'node:assert/strict';

import {
  normalizeDiscreteWidth,
  normalizeQuality,
  isOptimizableUnsplashUrl,
  optimizeImageUrl,
  buildImageSrcSet,
  resolveSmartImageRenderProps,
} from '../src/utils/imageUrl.js';

test('optimizeImageUrl normalizes Unsplash URLs preserving ixid/ixlib/fit/crop/hash and removing h', () => {
  // Sin parámetros
  const noParams = optimizeImageUrl('https://images.unsplash.com/photo-1619642751034-765dfdf7c58e', { width: 640, quality: 75 });
  assert.equal(noParams, 'https://images.unsplash.com/photo-1619642751034-765dfdf7c58e?w=640&q=75&auto=format');

  // Con ?q=80 previo
  const prevQ = optimizeImageUrl('https://images.unsplash.com/photo-1454165804606-c3d57bc86b40?q=80');
  assert.equal(prevQ, 'https://images.unsplash.com/photo-1454165804606-c3d57bc86b40?q=75&w=800&auto=format');

  // Con ixlib, fit, crop, h previo y fragmento
  const withExtras = optimizeImageUrl(
    'https://images.unsplash.com/photo-1511578314322-379afb476865?auto=format&fit=crop&w=1000&h=500&q=80&ixlib=rb-4.0.3#hero',
    { width: 640, quality: 75 }
  );
  const parsed = new URL(withExtras);
  assert.equal(parsed.searchParams.get('ixlib'), 'rb-4.0.3');
  assert.equal(parsed.searchParams.get('fit'), 'crop');
  assert.equal(parsed.searchParams.get('h'), null);
  assert.equal(parsed.searchParams.get('w'), '640');
  assert.equal(parsed.searchParams.get('q'), '75');
  assert.equal(parsed.searchParams.get('auto'), 'format');
  assert.equal(parsed.hash, '#hero');

  // Mayúsculas en hostname
  const upperHost = optimizeImageUrl('HTTPS://IMAGES.UNSPLASH.COM/photo-1509440159596-0249088772ff?q=80', { width: 640 });
  assert.equal(new URL(upperHost).searchParams.get('w'), '640');
  assert.equal(new URL(upperHost).searchParams.get('auto'), 'format');

  // Idempotencia
  assert.equal(optimizeImageUrl(withExtras, { width: 640, quality: 75 }), withExtras);
});

test('optimizeImageUrl leaves non-Unsplash, invalid, empty, fbcdn, relative, data URI, and similar subdomains untouched', () => {
  const cases = [
    '',
    null,
    undefined,
    123,
    'not-a-valid-url',
    '/assets/img/home.jpg',
    'data:image/png;base64,iVBORw0KGgo=',
    'https://images.unsplash.com.evil.test/photo-123.jpg',
    'https://scontent.fqro3-1.fna.fbcdn.net/v/t39.30808-6/123.jpg?oe=6B0CF760',
    'https://cdn.lcieducation.com/photo.jpg',
  ];

  for (const input of cases) {
    assert.equal(optimizeImageUrl(input), input);
    assert.equal(buildImageSrcSet(input), undefined);
  }
  assert.equal(isOptimizableUnsplashUrl('ftp://images.unsplash.com/photo.jpg'), false);
});

test('normalizeDiscreteWidth, normalizeQuality, and buildImageSrcSet handle out-of-range values', () => {
  assert.equal(normalizeDiscreteWidth(300), 400);
  assert.equal(normalizeDiscreteWidth(500), 640);
  assert.equal(normalizeDiscreteWidth(700), 800);
  assert.equal(normalizeDiscreteWidth(1000), 1280);
  assert.equal(normalizeDiscreteWidth(4000), 1280);
  assert.equal(normalizeDiscreteWidth(-10), 800);
  assert.equal(normalizeDiscreteWidth(NaN), 800);

  assert.equal(normalizeQuality(0), 75);
  assert.equal(normalizeQuality(150), 75);
  assert.equal(normalizeQuality('80'), 75);
  assert.equal(normalizeQuality(82.4), 82);

  const srcSet = buildImageSrcSet('https://images.unsplash.com/photo-1619642751034-765dfdf7c58e?q=80');
  assert.match(srcSet, /w=400.*400w,.*w=640.*640w,.*w=800.*800w/);
});

test('resolveSmartImageRenderProps applies lazy/async defaults, priority override, and single retry to original URL', () => {
  const unsplashUrl = 'https://images.unsplash.com/photo-1619642751034-765dfdf7c58e?q=80';
  const def = resolveSmartImageRenderProps({ src: unsplashUrl });
  assert.equal(def.imgAttributes.loading, 'lazy');
  assert.equal(def.imgAttributes.decoding, 'async');
  assert.equal(def.imgAttributes.fetchPriority, undefined);
  assert.equal(def.canRetryOriginal, true);
  assert.match(def.effectiveSrc, /w=800/);
  assert.ok(def.imgAttributes.srcSet);

  // Priority
  const prio = resolveSmartImageRenderProps({ src: '/assets/img/home.jpg', priority: true, width: 1280, height: 747 });
  assert.equal(prio.imgAttributes.loading, 'eager');
  assert.equal(prio.imgAttributes.fetchPriority, 'high');
  assert.equal(prio.imgAttributes.width, 1280);
  assert.equal(prio.imgAttributes.height, 747);
  assert.equal(prio.canRetryOriginal, false);

  // Caller explicit override
  const overridden = resolveSmartImageRenderProps({ src: '/assets/img/home.jpg', loading: 'eager', decoding: 'sync' });
  assert.equal(overridden.imgAttributes.loading, 'eager');
  assert.equal(overridden.imgAttributes.decoding, 'sync');

  // Single retry fallback to original URL
  const retried = resolveSmartImageRenderProps({ src: unsplashUrl, retryOriginal: true });
  assert.equal(retried.effectiveSrc, unsplashUrl);
  assert.equal(retried.canRetryOriginal, false);
  assert.equal(retried.imgAttributes.srcSet, undefined);
});
