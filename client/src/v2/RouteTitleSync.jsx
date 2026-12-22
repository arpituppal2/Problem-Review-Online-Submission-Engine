import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { titleForPath } from './routeTitles.js';

/* One listener for the whole app: workspace routes update the tab title on
   every navigation. Routes with a dedicated page title return null here and
   keep the title their own effect already set. */
export default function RouteTitleSync() {
  const { pathname } = useLocation();
  useEffect(() => {
    const title = titleForPath(pathname);
    if (title) document.title = title;
  }, [pathname]);
  return null;
}