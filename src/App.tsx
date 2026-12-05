import { lazy, Suspense } from 'react';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AddRoom } from './pages/AddRoom';
import { Capture } from './pages/capture/Capture';
import { CreateHome } from './pages/CreateHome';
import { HomeHub } from './pages/HomeHub';
import { HomesList } from './pages/HomesList';
import { RoomLayout } from './pages/RoomLayout';
import { RoomPhotos } from './pages/RoomPhotos';
import { WallEditor } from './pages/WallEditor';
import { StoreProvider } from './store';

// The AprilTag scanner loads its WASM detector on mount, so only load it when opened.
const ScannerScreen = lazy(() => import('./scanner/ScannerScreen'));
// The virtual tour pulls in three.js; load it on demand.
const Tour = lazy(() => import('./pages/Tour').then((m) => ({ default: m.Tour })));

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
          {/* The earlier assisted screen now lives inside the main app. */}
          <Route path="/assisted" element={<Navigate to="/" replace />} />
          <Route path="/home/:homeId" element={<Navigate to="rooms" replace />} />
          <Route path="/home/:homeId/rooms/new" element={<AddRoom />} />
          <Route path="/home/:homeId/room/:roomId/capture" element={<Capture />} />
          <Route path="/home/:homeId/room/:roomId/layout" element={<RoomLayout />} />
          <Route path="/home/:homeId/room/:roomId/photos" element={<RoomPhotos />} />
          <Route path="/home/:homeId/room/:roomId/wall/:surface" element={<WallEditor />} />
          <Route
            path="/home/:homeId/tour"
            element={
              <Suspense fallback={null}>
                <Tour />
              </Suspense>
            }
          />
          <Route path="/home/:homeId/:tab" element={<HomeHub />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </HashRouter>
    </StoreProvider>
  );
}
