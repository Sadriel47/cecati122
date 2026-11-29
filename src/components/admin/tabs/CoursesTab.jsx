import { CoursesTable } from '../CoursesTable';

export function CoursesTab({
  courses,
  totalLoadedCourses = 0,
  loading,
  error = null,
  onRetry,
  pendingCourseIds = [],
  searchTerm,
  setSearchTerm,
  categoryFilter = 'todos',
  setCategoryFilter,
  specialtyFilter = 'todas',
  setSpecialtyFilter,
  statusFilter = 'todos',
  setStatusFilter,
  catalogCategories = [],
  catalogSpecialties = [],
  onEditCourse,
  onDeleteCourse,
  onCreateCourse,
  onQuickUpdate,
  onToggleCourseStatus
}) {
  return (
    <CoursesTable
      courses={courses}
      totalLoadedCourses={totalLoadedCourses}
      loading={loading}
      error={error}
      onRetry={onRetry}
      pendingCourseIds={pendingCourseIds}
      searchTerm={searchTerm}
      setSearchTerm={setSearchTerm}
      categoryFilter={categoryFilter}
      setCategoryFilter={setCategoryFilter}
      specialtyFilter={specialtyFilter}
      setSpecialtyFilter={setSpecialtyFilter}
      statusFilter={statusFilter}
      setStatusFilter={setStatusFilter}
      catalogCategories={catalogCategories}
      catalogSpecialties={catalogSpecialties}
      onEditCourse={onEditCourse}
      onDeleteCourse={onDeleteCourse}
      onCreateCourse={onCreateCourse}
      onQuickUpdate={onQuickUpdate}
      onToggleCourseStatus={onToggleCourseStatus}
    />
  );
}
