import { useCallback, useEffect, useState } from 'react';
import { ThemeContext } from './themeContext';
import { setChartPalette } from './chartTheme';
import { PALETTE_KEY, readPalette, styleTag } from './paletteStore';

export const ThemeProvider = ({ children }) => {
  const [isDarkMode, setIsDarkMode] = useState(() => {
    try {
      return localStorage.getItem('cms-theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDarkMode);
    // Drop the pre-paint inline styles set by index.html; the stylesheet owns the theme from here on.
    document.documentElement.style.removeProperty('background-color');
    document.documentElement.style.removeProperty('color-scheme');
    try {
      localStorage.setItem('cms-theme', isDarkMode ? 'dark' : 'light');
    } catch {
      // Theme toggling still works when browser storage is unavailable.
    }
  }, [isDarkMode]);

  // The signed-in user's company palette and logo. The palette is cached so it paints at once and follows other open tabs;
  // PaletteSync keeps both current with the server and drops them when the signed-in user changes. Each person's light / dark choice above is separate and unaffected.
  const [palette, setPalette] = useState(readPalette);
  const applyPalette = useCallback((next) => {
    setPalette(next);
    try {
      localStorage.setItem(PALETTE_KEY, JSON.stringify(next));
    } catch {
      // The palette still applies for this page view.
    }
  }, []);

  const [brandLogo, setBrandLogo] = useState(null);

  useEffect(() => {
    styleTag().textContent = palette.css;
  }, [palette]);

  useEffect(() => {
    const onStorage = (event) => { if (event.key === PALETTE_KEY) setPalette(readPalette()); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Charts write colours into SVG attributes, so they get the values directly; set during render so they are in step.
  setChartPalette(palette.values);

  const toggleTheme = () => setIsDarkMode((prev) => !prev);

  return (
    <ThemeContext.Provider value={{ isDarkMode, toggleTheme, palette, applyPalette, brandLogo, setBrandLogo }}>
      {children}
    </ThemeContext.Provider>
  );
};
