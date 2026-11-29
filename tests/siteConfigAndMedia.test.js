import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EMPTY_SITE_CONFIG,
  DEFAULT_SITE_CONFIG,
  getCleanWhatsAppNumber,
  getWhatsAppUrl,
  getSiteConfigState,
} from '../src/services/siteConfigService.js';

function isValidImageSrc(src) {
  if (typeof src !== 'string') return false;
  const trimmed = src.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

test('Validación de URLs de imagen para SmartImage', () => {
  assert.equal(isValidImageSrc(''), false);
  assert.equal(isValidImageSrc('   '), false);
  assert.equal(isValidImageSrc(null), false);
  assert.equal(isValidImageSrc('not-a-valid-url'), false);
  assert.equal(isValidImageSrc('javascript:alert(1)'), false);
  assert.equal(isValidImageSrc('/assets/img/testimonial-profile-1.png'), true);
  assert.equal(isValidImageSrc('https://images.unsplash.com/photo-1509440159596-0249088772ff?q=80'), true);
});

test('EMPTY_SITE_CONFIG y DEFAULT_SITE_CONFIG conservan los 13 campos vacíos sin datos ficticios', () => {
  const expectedKeys = [
    'whatsapp',
    'facebook',
    'phone',
    'email',
    'instagram',
    'youtube',
    'tiktok',
    'address',
    'schedule',
    'bankName',
    'bankAccountHolder',
    'bankAccountNumber',
    'bankClabe',
  ];
  assert.deepEqual(Object.keys(EMPTY_SITE_CONFIG), expectedKeys);
  assert.deepEqual(DEFAULT_SITE_CONFIG, EMPTY_SITE_CONFIG);
  for (const key of expectedKeys) {
    assert.equal(EMPTY_SITE_CONFIG[key], '');
  }
});

test('getCleanWhatsAppNumber y getWhatsAppUrl no inventan números cuando faltan', () => {
  assert.equal(getCleanWhatsAppNumber(''), '');
  assert.equal(getCleanWhatsAppNumber('   '), '');
  assert.equal(getWhatsAppUrl('', 'Hola'), '');
  assert.equal(getCleanWhatsAppNumber('4426617408'), '524426617408');
  assert.equal(getWhatsAppUrl('4426617408', 'Hola'), 'https://wa.me/524426617408?text=Hola');
});

test('getSiteConfigState distingue documento existente, ausente y error de lectura', async () => {
  const fakeDb = { mocked: true };
  const fakeDoc = (_db, col, id) => ({ col, id });

  const missingState = await getSiteConfigState({
    firestoreDb: fakeDb,
    docFn: fakeDoc,
    getDocFn: async () => ({ exists: () => false }),
  });
  assert.equal(missingState.status, 'missing');
  assert.equal(missingState.exists, false);
  assert.equal(missingState.error, null);
  assert.equal(missingState.config.bankName, '');
  assert.equal(missingState.config.whatsapp, '');

  const existsState = await getSiteConfigState({
    firestoreDb: fakeDb,
    docFn: fakeDoc,
    getDocFn: async () => ({
      exists: () => true,
      data: () => ({ whatsapp: '4420001111', bankName: 'BANCO X' }),
    }),
  });
  assert.equal(existsState.status, 'exists');
  assert.equal(existsState.exists, true);
  assert.equal(existsState.config.whatsapp, '4420001111');
  assert.equal(existsState.config.bankName, 'BANCO X');
  assert.equal(existsState.config.phone, '');

  const errorState = await getSiteConfigState({
    firestoreDb: fakeDb,
    docFn: fakeDoc,
    getDocFn: async () => {
      throw new Error('Missing or insufficient permissions.');
    },
  });
  assert.equal(errorState.status, 'error');
  assert.equal(errorState.exists, null);
  assert.match(errorState.error, /permissions/i);
});
