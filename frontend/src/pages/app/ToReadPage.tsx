import { Navigate } from 'react-router-dom';

// Legacy URL kept as a permanent redirect: "To read" is now Favorites.
export default function ToReadPage() {
  return <Navigate to="/app/favorites" replace />;
}
