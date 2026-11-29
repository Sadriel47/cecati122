import { useState, useCallback, useMemo } from 'react';
import { calculateStorageUsage, calculateStorageUsageFromData } from '../../services/db';

export function useQuotaStats(collections = null) {
  const [manualStorageInfo, setManualStorageInfo] = useState(null);

  const derivedStorageInfo = useMemo(() => {
    if (!collections) return null;
    return calculateStorageUsageFromData(collections);
  }, [collections]);

  const fetchStorageInfo = useCallback(async (preloaded = null) => {
    try {
      const info = await calculateStorageUsage(preloaded || collections || {});
      setManualStorageInfo(info);
      return info;
    } catch (err) {
      console.warn('Error calculando cuotas de almacenamiento:', err);
      return null;
    }
  }, [collections]);

  return {
    storageInfo: derivedStorageInfo || manualStorageInfo,
    fetchStorageInfo,
  };
}
