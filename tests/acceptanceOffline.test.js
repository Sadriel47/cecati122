import test from 'node:test';
import assert from 'node:assert/strict';

import fs from 'node:fs';
import { formatDisplayCoursePrice } from '../src/utils/coursePriceUtils.js';
import { isValidImageSrc, resolveSmartImageState } from '../src/utils/imageUtils.js';
import { getWhatsAppUrl } from '../src/services/siteConfigService.js';

test('Bloque 3C — Precios: válido, cadena numérica, cero, null, vacío y no numérico', () => {
  // Número válido
  assert.equal(formatDisplayCoursePrice(1500), '1500');
  // Cadena numérica válida
  assert.equal(formatDisplayCoursePrice('1200'), '1200');
  assert.equal(formatDisplayCoursePrice('$1,200 MXN'), '$1,200 MXN');
  // Cero no se convierte en ausencia
  assert.equal(formatDisplayCoursePrice(0), '0');
  assert.equal(formatDisplayCoursePrice('0'), '0');
  assert.equal(formatDisplayCoursePrice('$0 MXN'), '$0 MXN');
  // Ausentes o inválidos -> cadena vacía (sin precio ficticio)
  assert.equal(formatDisplayCoursePrice(null), '');
  assert.equal(formatDisplayCoursePrice(undefined), '');
  assert.equal(formatDisplayCoursePrice(''), '');
  assert.equal(formatDisplayCoursePrice('   '), '');
  assert.equal(formatDisplayCoursePrice(NaN), '');
  assert.equal(formatDisplayCoursePrice(-100), '');
  assert.equal(formatDisplayCoursePrice('-100'), '');
  assert.equal(formatDisplayCoursePrice('no-numerico'), '');
});

test('Bloque 3D — SmartImage: URL válida, vacía, inválida, error de carga, accesibilidad y dimensiones', () => {
  // URL válida
  const validState = resolveSmartImageState({
    src: 'https://images.unsplash.com/photo-1509440159596-0249088772ff?q=80',
    alt: 'Curso de Panadería',
    className: 'w-full h-48 object-cover',
  });
  assert.equal(validState.mode, 'img');
  assert.equal(validState.alt, 'Curso de Panadería');
  assert.equal(validState.className, 'w-full h-48 object-cover');

  // URL vacía -> fallback accesible preservando dimensiones
  const emptyState = resolveSmartImageState({
    src: '',
    alt: 'Curso sin imagen',
    className: 'w-full h-48 object-cover',
  });
  assert.equal(emptyState.mode, 'fallback');
  assert.equal(emptyState.role, 'img');
  assert.equal(emptyState.ariaLabel, 'Curso sin imagen');
  assert.ok(emptyState.containerClassName.includes('w-full h-48'));

  // URL inválida -> fallback
  assert.equal(isValidImageSrc('javascript:alert(1)'), false);
  const invalidState = resolveSmartImageState({
    src: 'url-invalida',
    alt: '',
    fallbackLabel: 'Imagen no disponible',
    fallbackClassName: 'w-12 h-12 rounded-full',
  });
  assert.equal(invalidState.mode, 'fallback');
  assert.equal(invalidState.ariaLabel, 'Imagen no disponible');
  assert.ok(invalidState.containerClassName.includes('w-12 h-12 rounded-full'));

  // Error de carga HTTP -> fallback
  const errorState = resolveSmartImageState({
    src: 'https://scontent.fqro3-1.fna.fbcdn.net/broken.jpg',
    alt: 'Publicación CECATI',
    hasError: true,
    fallbackIcon: 'ri-user-line',
    className: 'w-full h-48',
  });
  assert.equal(errorState.mode, 'fallback');
  assert.equal(errorState.fallbackIcon, 'ri-user-line');
  assert.ok(errorState.containerClassName.includes('w-full h-48'));
});

test('G.3.9.5 — CourseSidebarInfo: sin WhatsApp vacío y botón Solicitar Información', () => {
  assert.equal(getWhatsAppUrl('', 'Hola'), '');
  assert.equal(getWhatsAppUrl('   ', 'Hola'), '');
  assert.equal(
    getWhatsAppUrl('4420001234', 'Hola'),
    'https://wa.me/524420001234?text=Hola'
  );

  const sidebarSrc = fs.readFileSync(
    new URL('../src/components/courses/CourseSidebarInfo.jsx', import.meta.url),
    'utf8'
  );
  assert.equal(sidebarSrc.includes('Apartar Lugar Ahora'), false);
  assert.equal(sidebarSrc.includes('Llenando Pre-Registro'), false);
  assert.equal(sidebarSrc.includes('Solicitar Información'), true);
  assert.equal(sidebarSrc.includes('hasValidWhatsAppLink &&'), true);
});
