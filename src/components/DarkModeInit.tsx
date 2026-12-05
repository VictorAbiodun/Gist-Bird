'use client';

import { useEffect } from 'react';

function applyThemeColor(isDark: boolean) {
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  metas.forEach((meta) => {
    meta.setAttribute('content', isDark ? '#0E1A13' : '#F3FBF5');
  });
}

export function DarkModeInit() {
  useEffect(() => {
    const saved = localStorage.getItem('gistbird_dark_mode');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = saved ? saved === '1' : prefersDark;
    document.documentElement.classList.toggle('dark', isDark);
    applyThemeColor(isDark);
  }, []);

  return null;
}
