import { useState, useEffect, lazy, Suspense } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Toaster } from 'react-hot-toast';
import { Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import DynamicNavbar from './components/layout/DynamicNavbar';
import AssistantLauncher from './components/ai/AssistantLauncher';

// Eager: the entry points a first-time visitor lands on.
import Home from './pages/Home';
import Login from './pages/Auth/Login';
import Signup from './pages/Auth/Signup';
import NotFound from './pages/NotFound';

/*
 * Everything else is route-split. The production bundle was a single 1.18 MB
 * chunk, so every visitor downloaded the admin console, the governance
 * widgets, Recharts and GSAP before the homepage could paint.
 *
 * The heaviest leaves are grouped deliberately: Recharts is pulled in by
 * Revenue, BudgetTracker and the SuperAdmin console, so those share a chunk
 * rather than duplicating it.
 */
const ForgotPassword       = lazy(() => import('./pages/Auth/ForgotPassword'));
const ResetPassword        = lazy(() => import('./pages/Auth/ResetPassword'));
const VerifyEmail          = lazy(() => import('./pages/Auth/VerifyEmail'));
const Inspiration          = lazy(() => import('./pages/Inspiration'));
const Contact              = lazy(() => import('./pages/Contact'));
const Dashboard            = lazy(() => import('./pages/Dashboard/Dashboard'));
const Revenue              = lazy(() => import('./pages/Revenue/Revenue'));
const Bookings             = lazy(() => import('./pages/Bookings/Bookings'));
const Services             = lazy(() => import('./pages/Services/Services'));
const Leads                = lazy(() => import('./pages/Leads/Leads'));
const TicketWallet         = lazy(() => import('./pages/Tickets/TicketWallet'));
const StaffScanner         = lazy(() => import('./pages/Staff/StaffScanner'));
const ExploreEvents        = lazy(() => import('./pages/Events/ExploreEvents'));
const EventDetail          = lazy(() => import('./pages/Events/EventDetail'));
const VendorMarketplace    = lazy(() => import('./pages/Vendors/VendorMarketplace'));
const VendorProfilePage    = lazy(() => import('./pages/Vendors/VendorProfilePage'));
const HowItWorks           = lazy(() => import('./pages/Public/HowItWorks'));
const PricingPasses        = lazy(() => import('./pages/Public/PricingPasses'));
const About                = lazy(() => import('./pages/Public/About'));
const AdminPanel           = lazy(() => import('./pages/Admin/AdminPanel'));
const EventPlanner         = lazy(() => import('./pages/Planner/EventPlanner'));
const Settings             = lazy(() => import('./pages/Settings/Settings'));
const NegotiationPage      = lazy(() => import('./pages/Bookings/NegotiationPage'));
const AvailabilityCalendar = lazy(() => import('./pages/Calendar/AvailabilityCalendar'));
const Notifications        = lazy(() => import('./pages/Notifications/Notifications'));
const BudgetTracker        = lazy(() => import('./pages/AI/BudgetTracker'));
const AIConcierge          = lazy(() => import('./pages/AI/AIConcierge'));
const Favorites            = lazy(() => import('./pages/Favorites/Favorites'));
const ProfileManager       = lazy(() => import('./pages/Vendors/ProfileManager'));
const VendorDesignStudio   = lazy(() => import('./pages/Vendors/VendorDesignStudio'));
const DesignLab            = lazy(() => import('./pages/DesignLab/DesignLab'));
const OrganizerProfile     = lazy(() => import('./pages/Organizer/OrganizerProfile'));
const OrganizerCard        = lazy(() => import('./pages/Organizer/OrganizerCard'));
const ProviderReviews      = lazy(() => import('./pages/Reviews/ProviderReviews'));
const ManageEvents         = lazy(() => import('./pages/Events/ManageEvents'));
const LiveRequests         = lazy(() => import('./pages/LiveRequests/LiveRequests'));

import './feature-styles.css';
import './gallery-styles.css';
import './mega-menu.css';

import { WebSocketProvider } from './context/WebSocketContext';
import { ThemeProvider } from './context/ThemeContext';
import ParticleBackground from './components/ParticleBackground';
import CustomLoader from './components/CustomLoader';

import { useSelector, useDispatch } from 'react-redux';
import { setCredentials, logout, authResolved } from './store/slices/authSlice';
import axios from './api/axios';
import { store } from './store';
import { authChannel, sessionHint } from './utils/authChannel';
import { loadRates, setMoneyLocale, useMoney } from './utils/money';
import ErrorBoundary from './components/ErrorBoundary';
import ProtectedRoute from './components/ProtectedRoute';

/** Shown for the moment a route's chunk is being fetched. */
function RouteFallback() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center" role="status" aria-live="polite">
      <span className="sr-only">Loading page…</span>
      <span className="w-8 h-8 border-2 border-brand/25 border-t-brand rounded-full animate-spin" />
    </div>
  );
}

function App() {
  const { user } = useSelector((state) => state.auth);
  // Prices show in the currency of the user's country (utils/money.js).
  const money = useMoney();
  useEffect(() => {
    axios.get('/locale').then((r) => loadRates(r.data.data)).catch(() => { /* fixed rates stay */ });
  }, []);
  useEffect(() => { setMoneyLocale(user?.locale); }, [user?.locale?.country, user?.locale?.region]); // eslint-disable-line react-hooks/exhaustive-deps
  const dispatch = useDispatch();
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();
  const location = useLocation();

  useEffect(() => {
    // Sessions used to be kept in localStorage. Clear anything left behind.
    ['token', 'refreshToken', 'user'].forEach((key) => localStorage.removeItem(key));

    // The cookie, not JavaScript, says whether we are signed in: ask the server.
    const checkAuth = async () => {
      // A visitor this browser has seen signed out has no session to check.
      if (sessionHint.maybeSignedIn()) {
        try {
          const res = await axios.get('/auth/me');
          if (res.data.success) dispatch(setCredentials({ user: res.data.user }));
        } catch {
          // Not signed in (or the session expired): stay on the public pages.
        }
      }
      dispatch(authResolved());
      setLoading(false);
    };

    checkAuth();
  }, [dispatch]);

  // Remember, for the next visit, whether this browser is signed in.
  useEffect(() => {
    if (!loading) sessionHint.set(!!user);
  }, [user, loading]);

  const handleLogout = async () => {
    try {
      await axios.post('/auth/logout');
    } catch {
      // Even if the call fails, drop the local state.
    }
    dispatch(logout());
    authChannel.post('logout');
    navigate('/login', { replace: true });
  };

  // Signing out must hold everywhere: other open tabs follow at once, and a
  // page the browser brings back (Back, or a tab left open) asks the server
  // again instead of showing the account from memory.
  useEffect(() => {
    const signedOut = () => {
      if (!store.getState().auth.user) return;
      dispatch(logout());
      navigate('/login', { replace: true });
    };
    let lastCheck = 0;
    const recheck = async (force) => {
      if (!store.getState().auth.user || (!force && Date.now() - lastCheck < 30000)) return;
      lastCheck = Date.now();
      try {
        const res = await axios.get('/auth/me');
        if (!res.data?.success) signedOut();
      } catch (err) {
        if (err.response?.status === 401 || err.response?.status === 403) signedOut();
      }
    };
    const onPageShow = (e) => { if (e.persisted) recheck(true); };
    const onVisible = () => { if (document.visibilityState === 'visible') recheck(false); };
    const stop = authChannel.listen((msg) => {
      if (msg === 'logout') signedOut();
      if (msg === 'login') window.location.reload();
    });
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stop();
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [dispatch, navigate]);

  return (
    <ThemeProvider>
      <Toaster
        position="top-right"
        toastOptions={{
          duration: 4000,
          style: {
            background: '#1e2130',
            color: '#f1f5f9',
            borderRadius: '12px',
            border: '1px solid rgba(255,255,255,0.08)',
            fontSize: '14px',
            fontWeight: 500,
          },
          success: { iconTheme: { primary: '#10B981', secondary: '#fff' } },
          error: { duration: 5000, iconTheme: { primary: '#F87171', secondary: '#fff' } },
        }}
      />
      <ErrorBoundary>
        {loading && <CustomLoader />}
        <ParticleBackground />
        <WebSocketProvider user={user}>
          <a href="#main-content" className="skip-link">Skip to main content</a>
          <div className="app-shell min-h-screen bg-bg text-fg">
            <DynamicNavbar user={user} onLogout={handleLogout} />
            <AssistantLauncher user={user} />

            <div className="w-full min-h-screen bg-bg text-fg pt-20">
              <main id="main-content" className="relative z-10 h-full">
                <AnimatePresence mode="wait">
                  {/* Lazy routes need a boundary while their chunk loads. */}
                  <Suspense fallback={<RouteFallback />}>
                  <Routes location={location} key={`${location.pathname}-${money.currency}-${money.rate}`}>
                    {/* ---------- Public ---------- */}
                    <Route path="/" element={user ? <Dashboard user={user} /> : <Home user={user} />} />
                    <Route path="/home" element={<Home user={user} />} />
                    <Route path="/inspiration" element={<Inspiration />} />
                    <Route path="/login" element={<Login onLoginSuccess={(u) => { dispatch(setCredentials({ user: u })); sessionHint.set(true); authChannel.post('login'); }} />} />
                    <Route path="/signup" element={<Signup onLoginSuccess={(u) => { dispatch(setCredentials({ user: u })); sessionHint.set(true); authChannel.post('login'); }} />} />
                    <Route path="/forgot-password" element={<ForgotPassword />} />
                    <Route path="/reset-password/:token" element={<ResetPassword />} />
                    <Route path="/verify-email" element={<VerifyEmail />} />
                    <Route path="/contact" element={<Contact />} />
                    <Route path="/events" element={<ExploreEvents user={user} />} />
                    <Route path="/events/:id" element={<EventDetail user={user} />} />
                    <Route path="/vendors" element={<VendorMarketplace user={user} />} />
                    <Route path="/vendor/:id" element={<VendorProfilePage user={user} />} />
                    <Route path="/how-it-works" element={<HowItWorks />} />
                    <Route path="/pricing" element={<PricingPasses />} />
                    <Route path="/about" element={<About />} />

                    {/* ---------- Any authenticated user ---------- */}
                    <Route element={<ProtectedRoute />}>
                      <Route path="/dashboard" element={<Dashboard user={user} />} />
                      {/* Bookings are the customer's view; providers manage the same bookings as Leads. */}
                      <Route path="/bookings" element={
                        user?.role === 'customer'
                          ? <Bookings user={user} />
                          : <Navigate to={user?.role === 'provider' ? '/leads' : '/dashboard'} replace />
                      } />
                      <Route path="/negotiate/:bookingId" element={<NegotiationPage />} />
                      <Route path="/tickets" element={<TicketWallet user={user} />} />
                      <Route path="/settings" element={<Settings user={user} />} />
                      <Route path="/notifications" element={<Notifications />} />
                      <Route path="/favorites" element={<Favorites />} />
                      <Route path="/budget-tracker" element={<BudgetTracker />} />
                      <Route path="/me" element={user?.role === 'customer' ? <OrganizerProfile /> : <Navigate to={user?.role === 'provider' ? '/my-profile' : '/settings'} replace />} />
                      <Route path="/organizer/:id" element={<OrganizerCard />} />
                      <Route path="/planner" element={user?.role === 'customer' ? <EventPlanner /> : <Navigate to="/dashboard" replace />} />
                      <Route path="/ai-concierge" element={<AIConcierge />} />
                      {/* Design Lab: kind = user (a vendor's own lab, id "me"), design or booking. */}
                      <Route path="/design-lab/:kind/:id" element={<DesignLab />} />
                      <Route path="/live-requests" element={['customer', 'provider'].includes(user?.role) ? <LiveRequests /> : <Navigate to="/dashboard" replace />} />
                    </Route>

                    {/* ---------- A vendor's own business (their packages, calendar, profile) ---------- */}
                    <Route element={<ProtectedRoute roles={['provider']} />}>
                      <Route path="/services" element={<Services user={user} />} />
                      <Route path="/calendar" element={<AvailabilityCalendar />} />
                      <Route path="/portfolio" element={<ProfileManager />} />
                      <Route path="/my-profile" element={<ProfileManager />} />
                      <Route path="/design-studio" element={<VendorDesignStudio />} />
                      <Route path="/reviews" element={<ProviderReviews />} />
                    </Route>

                    {/* ---------- Providers (and admins, for support) ---------- */}
                    <Route element={<ProtectedRoute roles={['provider', 'admin', 'superadmin']} />}>
                      <Route path="/revenue" element={<Revenue user={user} />} />
                      <Route path="/leads" element={<Leads user={user} />} />
                      <Route path="/my-events" element={<ManageEvents />} />
                      <Route path="/staff/scanner" element={<StaffScanner user={user} />} />
                    </Route>

                    {/* ---------- Admin only ---------- */}
                    <Route element={<ProtectedRoute roles={['admin', 'superadmin']} />}>
                      <Route path="/admin/users" element={<AdminPanel user={user} />} />
                      <Route path="/admin/events" element={<AdminPanel user={user} />} />
                      <Route path="/admin/content" element={<AdminPanel user={user} />} />
                      <Route path="/admin/announcements" element={<AdminPanel user={user} />} />
                    </Route>

                    <Route path="*" element={<NotFound />} />
                  </Routes>
                  </Suspense>
                </AnimatePresence>
              </main>
            </div>
          </div>
        </WebSocketProvider>
      </ErrorBoundary>
    </ThemeProvider>
  );
}

export default App;
