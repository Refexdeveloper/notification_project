import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import ApplicationDetail from '@/pages/applications/detail/page';

/**
 * Kissflow CEO short paths (/techhelpdesk, /travel, /expense, /solar).
 * Same Admin UI embed dashboard — URL stays on the short path (no nginx 302).
 */
export default function CeoShortDashboard({ appId }: { appId: string }) {
  const [searchParams, setSearchParams] = useSearchParams();

  useEffect(() => {
    const next = new URLSearchParams(searchParams);
    let changed = false;
    if (!next.get('embed')) {
      next.set('embed', '1');
      changed = true;
    }
    if (!next.get('mirror')) {
      next.set('mirror', '1');
      changed = true;
    }
    if (!next.get('tab')) {
      next.set('tab', 'dashboard');
      changed = true;
    }
    if (changed) setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  return <ApplicationDetail forcedAppId={appId} />;
}
