import { createContext, useContext, useState, useEffect, useCallback } from 'react';
import {
  getSiteConfigState,
  saveSiteConfig,
  EMPTY_SITE_CONFIG,
  getWhatsAppUrl,
  getCleanWhatsAppNumber,
} from '../services/siteConfigService';

const SiteConfigContext = createContext(null);

export function SiteConfigProvider({ children }) {
  const [config, setConfig] = useState(EMPTY_SITE_CONFIG);
  const [configStatus, setConfigStatus] = useState('loading'); // 'loading' | 'exists' | 'missing' | 'error'
  const [configError, setConfigError] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshConfig = useCallback(async () => {
    setLoading(true);
    try {
      const state = await getSiteConfigState();
      setConfig(state.config);
      setConfigStatus(state.status);
      setConfigError(state.error);
    } catch (err) {
      setConfig({ ...EMPTY_SITE_CONFIG });
      setConfigStatus('error');
      setConfigError(err?.message || 'Error al cargar la configuración.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshConfig();
  }, [refreshConfig]);

  const updateConfig = useCallback(async (newConfigData) => {
    const updated = await saveSiteConfig(newConfigData);
    setConfig((prev) => ({ ...prev, ...updated }));
    setConfigStatus('exists');
    setConfigError(null);
    return updated;
  }, []);

  const getWhatsAppLink = useCallback(
    (text = '') => getWhatsAppUrl(config.whatsapp, text),
    [config.whatsapp]
  );

  return (
    <SiteConfigContext.Provider
      value={{
        config,
        configStatus,
        configExists: configStatus === 'exists',
        configError,
        loading,
        updateConfig,
        refreshConfig,
        getWhatsAppLink,
        cleanWhatsAppNumber: getCleanWhatsAppNumber(config.whatsapp),
      }}
    >
      {children}
    </SiteConfigContext.Provider>
  );
}

export function useSiteConfig() {
  const context = useContext(SiteConfigContext);
  if (!context) {
    throw new Error('useSiteConfig debe ser usado dentro de un SiteConfigProvider');
  }
  return context;
}
