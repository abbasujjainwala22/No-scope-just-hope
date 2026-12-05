import { HomeApp } from '../ui/home/HomeApp';
import './assisted.css';

/**
 * Assisted floor plan, 3D Floor View and video-derived virtual tour, at #/assisted.
 * Uses the shared "homescore" IndexedDB (homes/floors/rooms/recordings/frames).
 * Styles are scoped under .assisted so they don't affect the main app.
 */
export default function AssistedScreen() {
  return (
    <div className="assisted">
      <main className="app">
        <p className="small" style={{ margin: 0, padding: '4px 0' }}>
          <a className="link" href="#/">
            ‹ HomeScore
          </a>{' '}
          <span className="muted">· Assisted plan &amp; virtual tour</span>
        </p>
        <HomeApp />
      </main>
    </div>
  );
}
