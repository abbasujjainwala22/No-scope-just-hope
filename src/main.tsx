import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { HomeApp } from './ui/home/HomeApp';
import './styles.css';

type Tab = 'assisted' | 'scanner';

/** Shell: assisted floor-plan workflow (default) and the existing AprilTag scanner / calibration tools. */
function Root() {
  const [tab, setTab] = useState<Tab>(() => (localStorage.getItem('homescore.tab') === 'scanner' ? 'scanner' : 'assisted'));
  useEffect(() => localStorage.setItem('homescore.tab', tab), [tab]);
  return (
    <>
      <nav className="topnav">
        <button className={tab === 'assisted' ? 'on' : ''} onClick={() => setTab('assisted')} data-testid="tab-assisted">
          Assisted floor plan
        </button>
        <button className={tab === 'scanner' ? 'on' : ''} onClick={() => setTab('scanner')} data-testid="tab-scanner">
          Scanner &amp; calibration
        </button>
      </nav>
      {/* Only one view is mounted at a time, so only one owns the camera. */}
      {tab === 'scanner' ? (
        <App />
      ) : (
        <main className="app">
          <HomeApp />
        </main>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
