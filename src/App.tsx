import { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { DailyWriteArrival } from './components/DailyWriteArrival';
import { Toast } from './components/Toast';
import { UpdateNotice } from './components/UpdateNotice';
import { LayoutProvider } from './layout';
import { HomeScreen } from './screens/HomeScreen';
import { CardsScreen } from './screens/CardsScreen';
import { FilesScreen } from './screens/FilesScreen';
import { FontLicenseScreen } from './screens/FontLicenseScreen';
import { LogsScreen } from './screens/LogsScreen';
import { OverviewScreen } from './screens/OverviewScreen';
import { PrivacyScreen } from './screens/PrivacyScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { StatsScreen } from './screens/StatsScreen';
import { TimelineScreen } from './screens/TimelineScreen';
import { WelcomeRevisitScreen } from './screens/WelcomeRevisitScreen';
import { FileUpdateProvider } from './screens/FileUpdateHost';
import { InstallAppLayer, InstallAppProvider } from './screens/InstallAppHost';
import { WhatsNewLayer, WhatsNewProvider } from './screens/WhatsNewHost';
import { Workspace } from './screens/Workspace';
import { WriteScreen } from './screens/WriteScreen';
import { SampleProvider } from './state/sampleStore';

export function App() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const apply = () => {
      const root = document.documentElement;
      if (!root) return;
      root.style.setProperty('--vv-height', `${viewport.height}px`);
      root.style.setProperty('--vv-offset', `${viewport.offsetTop}px`);
    };
    apply();
    viewport.addEventListener('resize', apply);
    viewport.addEventListener('scroll', apply);
    return () => {
      viewport.removeEventListener('resize', apply);
      viewport.removeEventListener('scroll', apply);
    };
  }, []);

  return (
    <SampleProvider>
      <LayoutProvider>
        <BrowserRouter>
          <InstallAppProvider>
            <WhatsNewProvider>
              <FileUpdateProvider>
              <DailyWriteArrival />
              <div className="app-shell">
                <Routes>
                  <Route path="/" element={<HomeScreen />} />
                  <Route path="/p/:projectId" element={<Workspace />}>
                    <Route index element={<Navigate to="write" replace />} />
                    <Route path="write/:chapterId?" element={<WriteScreen />} />
                    <Route path="cards" element={<CardsScreen />} />
                    <Route path="cards/timeline" element={<TimelineScreen />} />
                    <Route path="overview" element={<OverviewScreen />} />
                    <Route path="files" element={<FilesScreen />} />
                    <Route path="stats" element={<StatsScreen />} />
                    <Route path="settings" element={<SettingsScreen />} />
                    <Route path="font-license" element={<FontLicenseScreen />} />
                    <Route path="privacy" element={<PrivacyScreen />} />
                    <Route path="welcome" element={<WelcomeRevisitScreen />} />
                    <Route path="logs" element={<LogsScreen />} />
                  </Route>
                </Routes>
                <Toast />
                <UpdateNotice />
              </div>
              <WhatsNewLayer />
              <InstallAppLayer />
              </FileUpdateProvider>
            </WhatsNewProvider>
          </InstallAppProvider>
        </BrowserRouter>
      </LayoutProvider>
    </SampleProvider>
  );
}
