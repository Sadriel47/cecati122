import { Suspense, lazy, useState, useEffect, useCallback } from 'react';
import { getCourses, getTestimonials } from '../services/db';
import { getPosts } from '../services/postsService';
import { HeroSection } from '../components/home/HeroSection';
import { StatsRibbon } from '../components/home/StatsRibbon';
import { CertificationsSection } from '../components/home/CertificationsSection';
import { RecentPostsSection } from '../components/home/RecentPostsSection';
import { FacebookCommunitySection } from '../components/home/FacebookCommunitySection';

const FeaturedCourses = lazy(() =>
  import('../components/home/FeaturedCourses').then((m) => ({ default: m.FeaturedCourses }))
);
const TestimonialsSection = lazy(() =>
  import('../components/home/TestimonialsSection').then((m) => ({ default: m.TestimonialsSection }))
);

function SectionPlaceholder({ id, minHeightClass = 'min-h-[460px]', bgClass = 'bg-white dark:bg-zinc-950' }) {
  return (
    <section id={id} className={`py-20 ${bgClass} ${minHeightClass} flex items-center justify-center transition-colors duration-300`}>
      <i className="ri-loader-4-line ri-spin text-3xl text-cecati" aria-hidden="true"></i>
    </section>
  );
}

export default function Home() {
  const [courses, setCourses] = useState([]);
  const [loadingCourses, setLoadingCourses] = useState(true);
  const [coursesError, setCoursesError] = useState(null);
  const [recentPosts, setRecentPosts] = useState([]);
  const [featuredPosts, setFeaturedPosts] = useState([]);
  const [testimonials, setTestimonials] = useState([]);
  const [totalCount, setTotalCount] = useState(null);

  const loadCourses = useCallback(async () => {
    setLoadingCourses(true);
    setCoursesError(null);
    try {
      const data = await getCourses('todos', true);
      setCourses(data);
      setTotalCount(data.length);
    } catch (err) {
      console.error("Error al obtener cursos:", err);
      setCoursesError('No pudimos cargar los cursos destacados en este momento.');
    } finally {
      setLoadingCourses(false);
    }
  }, []);

  useEffect(() => {
    document.title = "CECATI 122 - Inicio";
    loadCourses();

    const fetchSecondary = async () => {
      try {
        const postsData = await getPosts('Todas');
        setRecentPosts(postsData.slice(0, 3));
        const pinned = postsData.filter((p) => p.pinned);
        setFeaturedPosts(pinned.length > 0 ? pinned : postsData.slice(0, 2));
      } catch (err) {
        console.error("Error al obtener noticias:", err);
      }

      try {
        const testimonialsData = await getTestimonials();
        setTestimonials(testimonialsData);
      } catch (err) {
        console.error("Error al obtener testimonios:", err);
      }
    };
    fetchSecondary();
  }, [loadCourses]);

  return (
    <main className="main overflow-hidden bg-white dark:bg-zinc-950 transition-colors duration-300">
      <HeroSection featuredPosts={featuredPosts} />
      <StatsRibbon totalCount={totalCount} />
      <Suspense fallback={<SectionPlaceholder id="cursos" minHeightClass="min-h-[520px]" bgClass="bg-white dark:bg-zinc-950" />}>
        <FeaturedCourses
          courses={courses}
          loading={loadingCourses}
          error={coursesError}
          onRetry={loadCourses}
        />
      </Suspense>
      <CertificationsSection />
      <Suspense fallback={<SectionPlaceholder id="testimonios" minHeightClass="min-h-[480px]" bgClass="bg-gray-50 dark:bg-gray-900/50" />}>
        <TestimonialsSection testimonials={testimonials} />
      </Suspense>
      <RecentPostsSection recentPosts={recentPosts} />
      <FacebookCommunitySection />
    </main>
  );
}
