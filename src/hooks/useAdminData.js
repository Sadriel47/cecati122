import { useState, useCallback, useEffect } from 'react';
import { useQuotaStats } from './admin/useQuotaStats';
import { useAdminRegistrations } from './admin/useAdminRegistrations';
import { useAdminNews } from './admin/useAdminNews';
import { useAdminTestimonials } from './admin/useAdminTestimonials';

/**
 * Hook de datos privados del panel administrativo.
 * Solo ejecuta consultas administrativas cuando `isAuthorized` es estrictamente true.
 */
export function useAdminData({ showToast, isAuthorized = false }) {
  const [adminTab, setAdminTab] = useState('courses');

  const [confirmModal, setConfirmModal] = useState({
    open: false, title: '', message: '', actionText: 'Eliminar', onConfirm: null
  });

  const { storageInfo, fetchStorageInfo } = useQuotaStats();
  const reg = useAdminRegistrations({ showToast });
  const news = useAdminNews({ showToast, setConfirmModal, fetchStorageInfo });
  const test = useAdminTestimonials({ showToast, setConfirmModal, fetchStorageInfo });

  const { fetchRegistrations, setRegistrations } = reg;
  const { fetchPosts } = news;
  const { fetchTestimonials } = test;

  useEffect(() => {
    document.title = 'Administración - CECATI 122';
    if (!isAuthorized) {
      setRegistrations([]);
      return;
    }
    fetchRegistrations();
    fetchPosts();
    fetchTestimonials();
  }, [isAuthorized, fetchRegistrations, fetchPosts, fetchTestimonials, setRegistrations]);

  return {
    storageInfo,
    fetchStorageInfo,
    adminTab,
    setAdminTab,
    confirmModal,
    setConfirmModal,
    ...reg,
    ...news,
    ...test,
  };
}
