import { lazy, Suspense } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AddRoom } from './pages/AddRoom';
import { Capture } from './pages/capture/Capture';
import { CreateHome } from './pages/CreateHome';
import { HomeHub } from './pages/HomeHub';
import { HomesList } from './pages/HomesList';
import { StoreProvider } from './store';

// The AprilTag scanner loads its WASM detector on mount, so only load it when opened.
const ScannerScreen = lazy(() => import('./scanner/ScannerScreen'));
// Assisted floor plan, 3D Floor View and video-derived virtual tour.
const AssistedScreen = lazy(() => import('./assisted/AssistedScreen'));

// HashRouter keeps deep links working on any static host (and with base: './').
export default function App() {
  return (
    <StoreProvider>
      <HashRouter>
        <Routes>
          <Route path="/" element={<HomesList />} />
          <Route path="/new" element={<CreateHome />} />
          <Route
            path="/scanner"
            element={
              <Suspense fallback={null}>
                <ScannerScreen />
              </Suspense>
            }
          />
          <Route
            path="/assisted"
            element={
              <Suspense fallback={null}>
                <AssistedScreen />
              </Suspense>
            }
          />
          <Route path="/home/:homeId" element={<Navigate to="rooms" replace />} />
          <Route path="/home/:homeId/rooms/new" element={<AddRoom />} />
          <Route path="/home/:homeId/room/:roomId/capture" element={<Capture />} />
          <Route path="/home/:homeId/:tab" element={<HomeHub />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </HashRouter>
    </StoreProvider>
  );
}
