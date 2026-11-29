import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { getCoursesPage, getCourseById } from '../services/db';
import { useCourseRegistration } from '../hooks/useCourseRegistration';
import { useCatalog } from '../context/CatalogContext';
import { CourseFilters } from '../components/courses/CourseFilters';
import { CourseGrid } from '../components/courses/CourseGrid';
import { PreRegisterModal } from '../components/courses/PreRegisterModal';
import { courseMatchesSearch } from '../utils/searchUtils';
import { filterCoursesByCatalog } from '../utils/catalogUtils';

function mergeUniqueCourses(existing, incoming) {
  const seen = new Set(existing.map((c) => String(c.id)));
  const merged = [...existing];
  for (const item of incoming) {
    if (item?.id && !seen.has(String(item.id))) {
      seen.add(String(item.id));
      merged.push(item);
    }
  }
  return merged;
}

export default function Cursos() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [courses, setCourses] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(null);
  const [category, setCategory] = useState('todos');
  const [specialty, setSpecialty] = useState('todas');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCourse, setSelectedCourse] = useState(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const loadingAllRef = useRef(false);

  const { categories, specialties, error: catalogError } = useCatalog();
  const reg = useCourseRegistration();

  const loadInitialCourses = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const page = await getCoursesPage({ publicOnly: true, pageSize: 24, forceRefresh });
      setCourses(page.courses);
      setNextCursor(page.nextCursor);
      setHasMore(page.hasMore);
    } catch (err) {
      console.error("Error cargando cursos:", err);
      setError('No fue posible cargar el catálogo de cursos en este momento.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    document.title = "Cursos - CECATI 122";
    window.scrollTo(0, 0);
    loadInitialCourses(false);
  }, [loadInitialCourses]);

  const handleLoadMore = useCallback(async () => {
    if (!hasMore || !nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await getCoursesPage({ publicOnly: true, pageSize: 24, cursor: nextCursor });
      setCourses((prev) => mergeUniqueCourses(prev, page.courses));
      setNextCursor(page.nextCursor);
      setHasMore(page.hasMore);
    } catch (err) {
      console.error("Error cargando más cursos:", err);
      setError('Error al cargar más cursos. Inténtalo de nuevo.');
    } finally {
      setLoadingMore(false);
    }
  }, [hasMore, nextCursor, loadingMore]);

  const isFiltering = category !== 'todos' || specialty !== 'todas' || searchTerm.trim() !== '';

  // Si el usuario filtra/busca y existen páginas pendientes, completamos la carga para no omitir coincidencias
  useEffect(() => {
    if (!isFiltering || !hasMore || !nextCursor || loadingAllRef.current) return;
    let cancelled = false;
    loadingAllRef.current = true;

    (async () => {
      setLoadingMore(true);
      try {
        let cursor = nextCursor;
        let more = hasMore;
        while (more && cursor && !cancelled) {
          const page = await getCoursesPage({ publicOnly: true, pageSize: 24, cursor });
          if (cancelled) break;
          setCourses((prev) => mergeUniqueCourses(prev, page.courses));
          cursor = page.nextCursor;
          more = page.hasMore;
          setNextCursor(cursor);
          setHasMore(more);
        }
      } catch (err) {
        if (!cancelled) {
          console.error("Error cargando catálogo completo para filtrar:", err);
          setError('No se pudieron cargar todas las páginas del catálogo.');
        }
      } finally {
        loadingAllRef.current = false;
        if (!cancelled) setLoadingMore(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isFiltering, hasMore, nextCursor]);

  const courseIdParam = searchParams.get('id') || searchParams.get('curso');

  useEffect(() => {
    if (!courseIdParam) {
      setSelectedCourse(null);
      return;
    }

    const found = courses.find((c) => String(c.id) === String(courseIdParam));
    if (found) {
      setSelectedCourse((prev) => {
        if (!prev || String(prev.id) !== String(found.id)) {
          setActiveTab('overview');
          reg.setRegisterSuccess(false);
          return found;
        }
        return prev;
      });
      return;
    }

    if (!loading) {
      getCourseById(courseIdParam)
        .then((fullDetails) => {
          if (fullDetails && fullDetails.status === 'active') {
            setActiveTab('overview');
            reg.setRegisterSuccess(false);
            setSelectedCourse(fullDetails);
          }
        })
        .catch(() => {});
    }
  }, [courses, courseIdParam, loading]);

  const filteredCourses = useMemo(() => {
    return filterCoursesByCatalog(courses, {
      category,
      specialty,
      searchTerm,
      specialties,
      categories,
      publicOnly: true,
      matchesSearchFn: courseMatchesSearch,
    });
  }, [courses, category, specialty, searchTerm, specialties, categories]);

  const handleOpenDetails = useCallback((course) => {
    const currentId = searchParams.get('id') || searchParams.get('curso');
    if (String(currentId) !== String(course.id)) {
      setSearchParams({ id: course.id });
    } else {
      setSelectedCourse(course);
      setActiveTab('overview');
      reg.setRegisterSuccess(false);
    }
  }, [reg, searchParams, setSearchParams]);

  const handleCloseModal = () => {
    reg.setRegisterSuccess(false);
    if (searchParams.get('id') || searchParams.get('curso')) {
      setSearchParams({}, { replace: true });
    } else {
      setSelectedCourse(null);
    }
  };

  return (
    <main className="main min-h-screen bg-white dark:bg-zinc-950 transition-colors duration-300">
      <CourseFilters
        category={category}
        setCategory={setCategory}
        specialty={specialty}
        setSpecialty={setSpecialty}
        searchTerm={searchTerm}
        setSearchTerm={setSearchTerm}
        courses={courses}
        onSelectCourse={handleOpenDetails}
        showCategoryBar={false}
      />

      <CourseGrid
        filteredCourses={filteredCourses}
        totalLoadedCourses={courses.length}
        loading={loading}
        loadingMore={loadingMore}
        hasMore={hasMore && !isFiltering}
        onLoadMore={handleLoadMore}
        error={error || (catalogError ? 'Error cargando el catálogo de especialidades.' : null)}
        onRetry={() => loadInitialCourses(true)}
        onOpenDetails={handleOpenDetails}
        onResetFilters={() => { setCategory('todos'); setSpecialty('todas'); setSearchTerm(''); }}
      />

      <PreRegisterModal
        selectedCourse={selectedCourse}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onClose={handleCloseModal}
        formData={reg.formData}
        setFormData={reg.setFormData}
        honeypot={reg.honeypot}
        setHoneypot={reg.setHoneypot}
        regError={reg.regError}
        registerSuccess={reg.registerSuccess}
        setRegisterSuccess={reg.setRegisterSuccess}
        submittingReg={reg.submittingReg}
        lastRegistered={reg.lastRegistered}
        handleRegisterSubmit={(e) => reg.handleRegisterSubmit(e, selectedCourse)}
      />
    </main>
  );
}
