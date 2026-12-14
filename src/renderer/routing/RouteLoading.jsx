import { useLocation } from 'react-router-dom';
import PageLoading from '../components/common/PageLoading';

/** Skeleton shaped like the page that is loading. */
const RouteLoading = () => {
  const { pathname } = useLocation();
  const layout = /^\/(code|macros|recordings)\//.test(pathname)
    ? 'editor'
    : /^\/(alts|bot|plugins)(\/|$)/.test(pathname)
      ? 'rows'
      : 'panels';

  return <PageLoading key={pathname} layout={layout} />;
};

export default RouteLoading;
