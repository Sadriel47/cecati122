import { parseNumericCoursePrice } from './coursePriceUtils.js';

/**
 * Calcula las métricas administrativas del catálogo de cursos.
 * - `activeCoursesCount` cuenta únicamente cursos con `status === 'active'` (no asume registros sin estado como activos).
 * - `avgCost` promedia únicamente cursos con precio numérico válido (>= 0), soportando decimales.
 * @param {Array<object>} courses
 */
export function computeCourseAdminStats(courses = []) {
  const safeCourses = Array.isArray(courses) ? courses : [];

  let activeCoursesCount = 0;
  let inactiveCoursesCount = 0;
  let draftCoursesCount = 0;
  let morningShiftsCount = 0;
  let priceSum = 0;
  let pricedCoursesCount = 0;

  for (const course of safeCourses) {
    if (!course || typeof course !== 'object') continue;

    if (course.status === 'active') activeCoursesCount += 1;
    else if (course.status === 'inactive') inactiveCoursesCount += 1;
    else if (course.status === 'draft') draftCoursesCount += 1;

    if (course.shift === 'Matutino') morningShiftsCount += 1;

    const numericPrice = parseNumericCoursePrice(course.price);
    if (numericPrice !== null) {
      priceSum += numericPrice;
      pricedCoursesCount += 1;
    }
  }

  const avgCost = pricedCoursesCount > 0
    ? Math.round((priceSum / pricedCoursesCount) * 100) / 100
    : 0;

  return {
    totalCourses: activeCoursesCount,
    activeCoursesCount,
    inactiveCoursesCount,
    draftCoursesCount,
    totalCoursesCount: safeCourses.length,
    morningShiftsCount,
    avgCost,
    pricedCoursesCount,
  };
}
