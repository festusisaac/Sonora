import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { colors } from '../theme/colors';
import { LocalPreferencesService, PREFERENCE_KEYS } from '../services/storage/localStorage';

export interface ThemeContextValue {
  highContrast: boolean;
  setHighContrast: (enabled: boolean) => void;
  colors: typeof colors;
}

const ThemeContext = createContext<ThemeContextValue>({
  highContrast: false,
  setHighContrast: () => {},
  colors,
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [highContrast, setHighContrastState] = useState(false);

  // Restore persisted preference on launch
  useEffect(() => {
    let mounted = true;
    LocalPreferencesService.getPreference<boolean>(PREFERENCE_KEYS.highContrast, false)
      .then((value) => {
        if (mounted) setHighContrastState(Boolean(value));
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, []);

  const setHighContrast = useCallback((enabled: boolean) => {
    setHighContrastState(enabled);
    void LocalPreferencesService.setPreference(PREFERENCE_KEYS.highContrast, enabled);
  }, []);

  return (
    <ThemeContext.Provider value={{ highContrast, setHighContrast, colors }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useAppTheme() {
  return useContext(ThemeContext);
}
