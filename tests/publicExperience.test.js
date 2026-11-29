import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const readSrc = (rel) => fs.readFileSync(path.resolve('src', rel), 'utf8');

test('G.4.5.1 — Header alinea breakpoints con styles.css (1150px), incluye atributos ARIA y no tiene enlaces vacíos', () => {
  const header = readSrc('components/Header.jsx');
  assert.match(header, /min-\[1150px\]/);
  assert.match(header, /max-\[1149px\]/);
  assert.doesNotMatch(header, /md:hidden|max-md:hidden/);
  assert.match(header, /aria-expanded=\{showMenu\}/);
  assert.match(header, /aria-controls="nav-menu"/);
  assert.doesNotMatch(header, /href=""|href="#"/);
});

test('G.4.5.1 — StatsRibbon, Home y Nosotros no contienen estadísticas ni direcciones hardcodeadas', () => {
  const stats = readSrc('components/home/StatsRibbon.jsx');
  const home = readSrc('pages/Home.jsx');
  const nosotros = readSrc('pages/Nosotros.jsx');

  assert.doesNotMatch(stats, /35|\+40|100%/);
  assert.doesNotMatch(home, /localStorage\.getItem\('cecati_course_count'\)|:\s*35\b/);
  assert.doesNotMatch(nosotros, /\+43|15\+|\+56,000|Venustiano Carranza/);
  assert.match(nosotros, /config\.address/);
});

test('G.4.5.1 — CourseDetailTabs y CourseSidebarInfo usan configuración real sin Banorte ni Matutino hardcodeado', () => {
  const tabs = readSrc('components/courses/CourseDetailTabs.jsx');
  const sidebar = readSrc('components/courses/CourseSidebarInfo.jsx');

  assert.doesNotMatch(tabs, /Banorte/);
  assert.match(tabs, /Boolean\(bankName && bankAccount && bankHolder\)/);
  assert.match(tabs, /configStatus === 'error'/);
  assert.match(tabs, /pendiente de publicación/);

  assert.doesNotMatch(sidebar, /selectedCourse\.shift \|\| 'Matutino'/);
  assert.match(sidebar, /No especificado/);
  assert.match(sidebar, /Solicitar Información/);
});

test('G.4.5.1 — HeroSection, Blog y FeaturedCourses evitan /blog/default, categorías fijas y spinner infinito', () => {
  const hero = readSrc('components/home/HeroSection.jsx');
  const blog = readSrc('pages/Blog.jsx');
  const featured = readSrc('components/home/FeaturedCourses.jsx');
  const cursos = readSrc('pages/Cursos.jsx');
  const filters = readSrc('components/courses/CourseFilters.jsx');

  assert.doesNotMatch(hero, /id:\s*'default'/);
  assert.doesNotMatch(blog, /const CATEGORIES\s*=/);
  assert.match(blog, /availableCategories/);
  assert.match(featured, /Aún no hay cursos activos disponibles/);
  assert.match(featured, /Reintentar/);

  // Decisiones conservadas explícitamente
  assert.match(cursos, /showCategoryBar=\{false\}/);
  assert.match(filters, /Ya iniciamos nuestro Bloque 2/);
});
