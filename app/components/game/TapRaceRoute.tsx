'use client';

import { useEffect, useSyncExternalStore } from 'react';
import dynamic from 'next/dynamic';
import { getIsDark, getServerIsDark, subscribeTheme } from '../../lib/theme';
import IconSprite from '../IconSprite';
import { TapRaceSkeleton } from '../Skeletons';

// Fuera de la SPA de hash (app/page.tsx): aqui se montan por cuenta propia iconos y tema. La vista (sesion, canal)
// solo se renderiza en cliente, igual que las vistas de la SPA.
const TapRaceView = dynamic(() => import('./TapRaceView'), {
  ssr: false,
  loading: () => <TapRaceSkeleton />,
});

export default function TapRaceRoute() {
  const isDark = useSyncExternalStore(subscribeTheme, getIsDark, getServerIsDark);

  useEffect(() => {
    document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
  }, [isDark]);

  return (
    <>
      <IconSprite />
      <TapRaceView />
    </>
  );
}
