import type { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Spin } from 'antd';
import { useAuth } from './auth';
import Login from './pages/Login';
import Home from './pages/Home';
import CanvasPage from './pages/Canvas';
import SharedCanvas from './pages/SharedCanvas';
import Usage from './pages/Usage';

function RequireAuth({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="app-loading">
        <Spin />
      </div>
    );
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

export default function App() {
  const { user, loading } = useAuth();

  return (
    <Routes>
      <Route
        path="/login"
        element={
          loading ? (
            <div className="app-loading">
              <Spin />
            </div>
          ) : user ? (
            <Navigate to="/" replace />
          ) : (
            <Login />
          )
        }
      />
      <Route
        path="/"
        element={
          <RequireAuth>
            <Home />
          </RequireAuth>
        }
      />
      <Route
        path="/c/:canvasId"
        element={
          <RequireAuth>
            <CanvasPage />
          </RequireAuth>
        }
      />
      <Route
        path="/usage"
        element={
          <RequireAuth>
            <Usage />
          </RequireAuth>
        }
      />
      {/* 只读分享链接，无需登录 */}
      <Route path="/s/:token" element={<SharedCanvas />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}