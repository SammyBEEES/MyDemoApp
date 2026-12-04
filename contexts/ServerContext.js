import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  clearServerConfig,
  getDefaultServerKey,
  getDefaultServerUrl,
  loadServerConfig,
  saveServerConfig,
} from '../services/serverConfig';

const ServerContext = createContext(null);

export function ServerProvider({ children }) {
  const [config, setConfig] = useState({ url: getDefaultServerUrl(), key: getDefaultServerKey() });
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    loadServerConfig().then((next) => {
      if (active) {
        setConfig(next);
        setLoading(false);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const value = useMemo(
    () => ({
      config,
      loading,
      configured: Boolean(config.url && config.key),
      defaultUrl: getDefaultServerUrl(),
      defaultKey: getDefaultServerKey(),
      save: async (next) => {
        const saved = await saveServerConfig(next);
        setConfig(saved);
        return saved;
      },
      clear: async () => {
        const saved = await clearServerConfig();
        setConfig(saved);
        return saved;
      },
    }),
    [config, loading]
  );

  return <ServerContext.Provider value={value}>{children}</ServerContext.Provider>;
}

export function useServer() {
  const context = useContext(ServerContext);
  if (!context) {
    throw new Error('useServer must be used inside ServerProvider');
  }
  return context;
}
