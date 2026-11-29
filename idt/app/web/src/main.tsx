import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router";
import { shouldRetry } from "./api.ts";
import { AppShell } from "./components/AppShell.tsx";
import { Activity } from "./pages/Activity.tsx";
import { AddFunds } from "./pages/AddFunds.tsx";
import { AssetDetail } from "./pages/AssetDetail.tsx";
import { MarketsBrowse } from "./pages/Browse.tsx";
import { Home } from "./pages/Home.tsx";
import { Jars } from "./pages/Jars.tsx";
import { Journal } from "./pages/Journal.tsx";
import { Markets } from "./pages/Markets.tsx";
import { ForgotPassword, ResetPassword } from "./pages/PasswordReset.tsx";
import { Send } from "./pages/Send.tsx";
import { Settings } from "./pages/Settings.tsx";
import { SignIn } from "./pages/SignIn.tsx";
import { SignUp } from "./pages/SignUp.tsx";
import { Trade } from "./pages/Trade.tsx";
import "./styles.css";
import { initTheme } from "./theme.ts";

// Redirects for moved or hidden paths; by default the query string is carried over.
function Moved({ to, keepSearch = true }: { to: string; keepSearch?: boolean }) {
  const { search } = useLocation();
  return <Navigate to={keepSearch ? `${to}${search}` : to} replace />;
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: shouldRetry,
      refetchOnWindowFocus: false,
      staleTime: 10_000,
    },
  },
});

// PWA: the service worker caches only the app shell and static assets (never /api). Dev builds skip it so
// Vite's HMR is never served stale.
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
}

// theme-init.js has normally applied the saved theme already; this covers a cached page without it.
initTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/signup" element={<SignUp />} />
          <Route path="/login" element={<SignIn />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          <Route element={<AppShell />}>
            <Route index element={<Home />} />
            <Route path="/predictions" element={<Markets />} />
            {/* Ask and Shifts are hidden (product decision 2026-11-26); pages/Ask.tsx and pages/Shifts.tsx stay in the tree. */}
            <Route path="/predictions/shifts" element={<Moved to="/predictions" keepSearch={false} />} />
            <Route path="/predictions/ask" element={<Moved to="/predictions" keepSearch={false} />} />
            <Route path="/shifts" element={<Moved to="/predictions" keepSearch={false} />} />
            <Route path="/ask" element={<Moved to="/predictions" keepSearch={false} />} />
            <Route path="/jars" element={<Jars />} />
            <Route path="/markets" element={<MarketsBrowse />} />
            <Route path="/asset/:symbol" element={<AssetDetail />} />
            <Route path="/journal" element={<Journal />} />
            <Route path="/wallet" element={<Moved to="/" />} />
            <Route path="/trade" element={<Trade />} />
            <Route path="/add-funds" element={<AddFunds />} />
            <Route path="/send" element={<Send />} />
            <Route path="/activity" element={<Activity />} />
            <Route path="/settings" element={<Settings />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
