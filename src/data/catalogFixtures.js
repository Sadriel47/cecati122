/**
 * Fixtures locales iniciales del catálogo dinámico de categorías y especialidades de CECATI 122.
 * Solo uso local / pruebas / respaldo previo al poblado controlado en Firestore.
 */

export const INITIAL_CATEGORIES = [
  {
    id: 'salud-y-educacion',
    slug: 'salud-y-educacion',
    name: 'Salud y Educación',
    icon: 'ri-heart-pulse-line',
    order: 1,
    active: true,
    provisional: false,
  },
  {
    id: 'industrial-y-mantenimiento',
    slug: 'industrial-y-mantenimiento',
    name: 'Industrial y Mantenimiento',
    icon: 'ri-tools-line',
    order: 2,
    active: true,
    provisional: false,
  },
  {
    id: 'tecnologia',
    slug: 'tecnologia',
    name: 'Tecnología',
    icon: 'ri-computer-line',
    order: 3,
    active: true,
    provisional: false,
  },
  {
    id: 'administracion',
    slug: 'administracion',
    name: 'Administración',
    icon: 'ri-briefcase-line',
    order: 4,
    active: true,
    provisional: false,
  },
  {
    id: 'estilismo-y-belleza',
    slug: 'estilismo-y-belleza',
    name: 'Estilismo y Belleza',
    icon: 'ri-scissors-line',
    order: 5,
    active: true,
    provisional: false,
  },
  {
    id: 'textil-y-confeccion',
    slug: 'textil-y-confeccion',
    name: 'Textil y Confección',
    icon: 'ri-shirt-line',
    order: 6,
    active: true,
    provisional: false,
  },
  {
    id: 'gastronomia',
    slug: 'gastronomia',
    name: 'Gastronomía',
    icon: 'ri-cake-3-line',
    order: 7,
    active: true,
    provisional: false,
  },
  {
    id: 'idiomas',
    slug: 'idiomas',
    name: 'Idiomas',
    icon: 'ri-global-line',
    order: 8,
    active: true,
    provisional: false,
  },
];

export const INITIAL_SPECIALTIES = [
  // Especialidades confirmadas (7)
  {
    id: 'asistente-educativo',
    slug: 'asistente-educativo',
    name: 'Asistente Educativo',
    shortLabel: 'Asistente Educativo',
    categoryId: 'salud-y-educacion',
    icon: 'ri-user-heart-line',
    keywords: [
      'asistente educativo', 'nineras', 'niñeras', 'cuidado infantil',
      'educacion', 'educación', 'preescolar', 'guarderia', 'guardería'
    ],
    order: 1,
    active: true,
    provisional: false,
  },
  {
    id: 'tecnologia-informatica',
    slug: 'tecnologia-informatica',
    name: 'Tecnología e Informática',
    shortLabel: 'Tecnología',
    categoryId: 'tecnologia',
    icon: 'ri-computer-line',
    keywords: [
      'tecnologia', 'tecnología', 'informatica', 'informática', 'ofimatica',
      'ofimática', 'office', 'excel', 'word', 'expresion grafica', 'diseño digital'
    ],
    order: 1,
    active: true,
    provisional: false,
  },
  {
    id: 'administracion-negocios',
    slug: 'administracion-negocios',
    name: 'Administración y Negocios',
    shortLabel: 'Administración',
    categoryId: 'administracion',
    icon: 'ri-briefcase-line',
    keywords: [
      'administracion', 'administración', 'negocios', 'modelos de negocios',
      'emprendimiento', 'contabilidad', 'gestion', 'gestión'
    ],
    order: 1,
    active: true,
    provisional: false,
  },
  {
    id: 'estilismo-diseno-imagen',
    slug: 'estilismo-diseno-imagen',
    name: 'Estilismo y Diseño de Imagen',
    shortLabel: 'Estilismo',
    categoryId: 'estilismo-y-belleza',
    icon: 'ri-scissors-line',
    keywords: [
      'estilismo', 'diseño de imagen', 'corte de cabello', 'cortes',
      'peinados', 'brushing', 'corte infantil', 'peluqueria', 'peluquería'
    ],
    order: 1,
    active: true,
    provisional: false,
  },
  {
    id: 'confeccion-prendas-vestir',
    slug: 'confeccion-prendas-vestir',
    name: 'Confección de Prendas de Vestir',
    shortLabel: 'Confección',
    categoryId: 'textil-y-confeccion',
    icon: 'ri-shirt-line',
    keywords: [
      'textil', 'confeccion', 'confección', 'prendas de vestir',
      'costura', 'patronaje', 'corte y confeccion', 'corte y confección'
    ],
    order: 1,
    active: true,
    provisional: false,
  },
  {
    id: 'alimentos-bebidas',
    slug: 'alimentos-bebidas',
    name: 'Alimentos y Bebidas',
    shortLabel: 'Alimentos',
    categoryId: 'gastronomia',
    icon: 'ri-cake-3-line',
    keywords: [
      'gastronomia', 'gastronomía', 'alimentos', 'bebidas',
      'panaderia', 'panadería', 'cocina', 'reposteria', 'repostería'
    ],
    order: 1,
    active: true,
    provisional: false,
  },
  {
    id: 'ingles',
    slug: 'ingles',
    name: 'Inglés',
    shortLabel: 'Inglés',
    categoryId: 'idiomas',
    icon: 'ri-global-line',
    keywords: [
      'idiomas', 'ingles', 'inglés', 'english', 'conversacion', 'conversación'
    ],
    order: 1,
    active: true,
    provisional: false,
  },

  // Especialidades provisionales (2 — pendientes de confirmación definitiva del plantel)
  {
    id: 'mantenimiento-automotriz',
    slug: 'mantenimiento-automotriz',
    name: 'Mantenimiento Automotriz',
    shortLabel: 'Automotriz',
    categoryId: 'industrial-y-mantenimiento',
    icon: 'ri-car-line',
    keywords: [
      'automotriz', 'mecanica', 'mecánica', 'electromecanico', 'electromecánico',
      'sistema electronico', 'sistema electrónico', 'suspension', 'alineacion'
    ],
    order: 1,
    active: true,
    provisional: true,
  },
  {
    id: 'cosmetologia',
    slug: 'cosmetologia',
    name: 'Cosmetología',
    shortLabel: 'Cosmetología',
    categoryId: 'estilismo-y-belleza',
    icon: 'ri-sparkling-line',
    keywords: [
      'cosmetologia', 'cosmetología', 'masaje', 'masajes', 'estetica', 'estética'
    ],
    order: 2,
    active: true,
    provisional: true,
  },
];
