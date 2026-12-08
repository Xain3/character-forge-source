import {useEffect, useState} from 'react';
import {Monitor, Moon, Sun} from '../../shared/icons';
import {readTheme, saveTheme, themeChangeEvent, type ThemeMode} from './theme';

export const modeIcons = {system: Monitor, light: Sun, dark: Moon};

export function useThemeMode() {
  const [mode, setMode] = useState<ThemeMode>(() => readTheme().mode);

  useEffect(() => {
    const updateMode = () => setMode(readTheme().mode);
    window.addEventListener(themeChangeEvent, updateMode);
    return () => window.removeEventListener(themeChangeEvent, updateMode);
  }, []);

  function changeMode(nextMode: ThemeMode) {
    try {
      saveTheme({...readTheme(), mode: nextMode});
      setMode(nextMode);
      return true;
    } catch {
      setMode(readTheme().mode);
      return false;
    }
  }

  return {mode, changeMode};
}
