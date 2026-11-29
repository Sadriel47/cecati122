import { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import { SiteConfigProvider } from './context/SiteConfigContext';
import { CatalogProvider } from './context/CatalogContext';
import Header from './components/Header';
import Footer from './components/Footer';
import ScrollToTop from './components/ScrollToTop';
import { RouteFallback } from './components/common/RouteFallback';
import { ChunkErrorBoundary } from './components/common/ChunkErrorBoundary';
import Home from './pages/Home';

const Nosotros = lazy(() => import('./pages/Nosotros'));
const Cursos = lazy(() => import('./pages/Cursos'));
const Blog = lazy(() => import('./pages/Blog'));
const BlogPostDetail = lazy(() => import('./pages/BlogPostDetail'));
const Admin = lazy(() => import('./pages/Admin'));
const NotFound = lazy(() => import('./pages/NotFound'));

export default function App() {
  return (
    <AuthProvider>
      <SiteConfigProvider>
        <CatalogProvider autoLoad={false}>
          <Router>
            <ScrollToTop />
            <div className="app-container flex flex-col min-h-screen">
              <Header />

              {/* Main page content area */}
              <main className="flex-1">
                <ChunkErrorBoundary>
                  <Suspense fallback={<RouteFallback />}>
                    <Routes>
                      <Route path="/" element={<Home />} />
                      <Route path="/nosotros" element={<Nosotros />} />
                      <Route path="/cursos" element={<Cursos />} />
                      <Route path="/blog" element={<Blog />} />
                      <Route path="/blog/:id" element={<BlogPostDetail />} />
                      {/* Ruta pública para login / protegida internamente por useAdminAuth */}
                      <Route path="/admin" element={<Admin />} />
                      {/* Ruta para páginas no encontradas (404) */}
                      <Route path="*" element={<NotFound />} />
                    </Routes>
                  </Suspense>
                </ChunkErrorBoundary>
              </main>

              <Footer />
            </div>
          </Router>
        </CatalogProvider>
      </SiteConfigProvider>
    </AuthProvider>
  );
}
