import { createRootRoute, Outlet } from '@tanstack/react-router';
import { useEffect } from 'react';
import { MotionConfig } from 'motion/react';
import { themeStore } from '@/lib/themeStore';
import { authStore } from '@/lib/authStore';

export const Route = createRootRoute({
  component: RootComponent,
});

function RootComponent() {
  useEffect(() => {
    const applyTheme = (theme: string) => {
      const root = document.documentElement;
      if (theme === 'dark') {
        root.classList.add('dark');
      } else {
        root.classList.remove('dark');
      }
    };
    applyTheme(themeStore.getTheme());
    const unsub = themeStore.subscribe(applyTheme);
    authStore.initSession();
    return unsub;
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <Outlet />
    </MotionConfig>
  );
}
