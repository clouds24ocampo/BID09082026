import React, { Suspense, lazy, useState } from "react";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { SyncProvider } from "./sync/SyncContext";
import { LoginPage } from "./components/auth/LoginPage";
import { RegisterPage } from "./components/auth/RegisterPage";
import { LandingWebsiteView } from "./components/landing/LandingWebsiteView";
import { AppShell } from "./components/layout/AppShell";
import VaultErrorBoundary from "./components/common/VaultErrorBoundary";
import { JamaiLegalAdvisor } from "./components/common/JamaiLegalAdvisor";

// Tab loaders: reused for React.lazy AND instant hover/idle prefetching so tab switches have zero delay.
const TAB_LOADERS: Record<string, () => Promise<any>> = {
  dashboard: () => import("./components/dashboard/DashboardView").then((m) => ({ default: m.DashboardView })),
  "ai-commander": () => import("./components/ai/BiDocsAiView").then((m) => ({ default: m.BiDocsAiView })),
  vault: () => import("./components/vault/DocumentVaultView").then((m) => ({ default: m.DocumentVaultView })),
  opportunities: () => import("./components/opportunities/OpportunityFinderView").then((m) => ({ default: m.OpportunityFinderView })),
  bids: () => import("./components/bids/bidpackage").then((m) => ({ default: m.BidPackageBuilderView })),
  payments: () => import("./components/payments/PaymentDocumentsView").then((m) => ({ default: m.PaymentDocumentsView })),
  ledger: () => import("./components/ledger/LedgerView").then((m) => ({ default: m.LedgerView })),
  inventory: () => import("./components/inventory/InventoryView").then((m) => ({ default: m.InventoryView })),
  forms: () => import("./components/forms/FormsDirectoryView").then((m) => ({ default: m.FormsDirectoryView })),
  covers: () => import("./components/covers/PackagingCoversView").then((m) => ({ default: m.PackagingCoversView })),
  settings: () => import("./components/settings/TenantSettingsView").then((m) => ({ default: m.TenantSettingsView })),
  profile: () => import("./components/profile/CompanyProfileView").then((m) => ({ default: m.CompanyProfileView })),
  "project-profile": () => import("./components/projects/ProjectProfileView").then((m) => ({ default: m.ProjectProfileView })),
  crm: () => import("./components/crm/CrmView").then((m) => ({ default: m.CrmView })),
  "audit-trail": () => import("./components/audit/AuditTrailView").then((m) => ({ default: m.AuditTrailView })),
  transport: () => import("./components/transport/TransportationView").then((m) => ({ default: m.TransportationView })),
  pow: () => import("./components/vault/templates/POW"),
};

const prefetchedTabs = new Set<string>();
function prefetchTab(tabId: string): void {
  if (prefetchedTabs.has(tabId)) return;
  const loader = TAB_LOADERS[tabId];
  if (!loader) return;
  prefetchedTabs.add(tabId);
  loader().catch(() => { prefetchedTabs.delete(tabId); });
}

// Tab views load on demand so the first screen only downloads the shell.
const DashboardView = lazy(TAB_LOADERS.dashboard);
const BiDocsAiView = lazy(TAB_LOADERS["ai-commander"]);
const DocumentVaultView = lazy(TAB_LOADERS.vault);
const OpportunityFinderView = lazy(TAB_LOADERS.opportunities);
const BidPackageBuilderView = lazy(TAB_LOADERS.bids);
const PaymentDocumentsView = lazy(TAB_LOADERS.payments);
const LedgerView = lazy(TAB_LOADERS.ledger);
const InventoryView = lazy(TAB_LOADERS.inventory);
const FormsDirectoryView = lazy(TAB_LOADERS.forms);
const PackagingCoversView = lazy(TAB_LOADERS.covers);
const TenantSettingsView = lazy(TAB_LOADERS.settings);
const CompanyProfileView = lazy(TAB_LOADERS.profile);
const ProjectProfileView = lazy(TAB_LOADERS["project-profile"]);
const CrmView = lazy(TAB_LOADERS.crm);
const AuditTrailView = lazy(TAB_LOADERS["audit-trail"]);
const TransportationView = lazy(TAB_LOADERS.transport);
const PowModal = lazy(TAB_LOADERS.pow);

// Tab ids that exist; stale history state (e.g. the removed "tor" tab) falls back to dashboard.
const VALID_TABS = new Set([
  "dashboard", "ai-commander", "pow", "opportunities", "project-profile", "vault", "bids",
  "payments", "ledger", "inventory", "transport", "crm", "audit-trail", "covers", "forms", "profile", "settings",
]);

const MainApp: React.FC = () => {
  const { currentUser, currentTenant, hasAccounts } = useAuth();
  const [authMode, setAuthMode] = useState<"landing" | "login" | "register" | "app">(() => {
    if (typeof window !== "undefined" && typeof window.sessionStorage !== "undefined") {
      try {
        const saved = window.sessionStorage.getItem("bidocs_auth_mode");
        if (saved === "landing" || saved === "login" || saved === "register" || saved === "app") {
          return saved as "landing" | "login" | "register" | "app";
        }
      } catch (_) {}
    }
    return "landing";
  });
  const [activeTab, setActiveTab] = useState("dashboard");
  const [tabHistory, setTabHistory] = useState<string[]>([]);

  const handleSetAuthMode = (mode: "landing" | "login" | "register" | "app") => {
    if (typeof window !== "undefined" && typeof window.sessionStorage !== "undefined") {
      try {
        window.sessionStorage.setItem("bidocs_auth_mode", mode);
      } catch (_) {}
    }
    setAuthMode(mode);
  };

  // Automatically transition to "app" when user logs in or registers
  React.useEffect(() => {
    if (
      currentUser &&
      currentTenant &&
      (authMode === "login" || authMode === "register")
    ) {
      handleSetAuthMode("app");
    }
  }, [currentUser, currentTenant, authMode]);

  // Keep the browser History API in sync with the tab stack so the browser
  // Back/Forward buttons move between modules instead of doing nothing/leaving.
  const navStackRef = React.useRef<string[]>(["dashboard"]);
  const isApp = authMode === "app";

  React.useEffect(() => {
    if (!isApp || typeof window === "undefined") return;
    window.history.replaceState({ bidocsStack: navStackRef.current }, "");
    const onPopState = (e: PopStateEvent) => {
      const stack: string[] | undefined = e.state?.bidocsStack;
      if (Array.isArray(stack) && stack.length > 0 && stack.every((t) => VALID_TABS.has(t))) {
        navStackRef.current = stack;
        setTabHistory(stack.slice(0, -1));
        setActiveTab(stack[stack.length - 1]);
      } else {
        navStackRef.current = ["dashboard"];
        setTabHistory([]);
        setActiveTab("dashboard");
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [isApp]);

  // Gently warm up all module chunks during browser idle time so every tab switch is instantaneous.
  React.useEffect(() => {
    if (!isApp || typeof window === "undefined") return;
    const priorityTabs = [
      "ai-commander", "pow", "crm", "vault", "project-profile", "ledger",
      "transport", "audit-trail", "bids", "payments", "inventory",
      "covers", "forms", "profile", "settings",
    ];
    let cancelled = false;
    let idx = 0;
    const ric = (window as any).requestIdleCallback as ((cb: () => void, opts?: { timeout: number }) => number) | undefined;
    const cic = (window as any).cancelIdleCallback as ((id: number) => void) | undefined;
    let handle: number | ReturnType<typeof setTimeout>;
    const pump = () => {
      if (cancelled || idx >= priorityTabs.length) return;
      // Warm 2 small chunks per idle slice so all modules finish preloading smoothly within ~1.5s.
      prefetchTab(priorityTabs[idx++]);
      if (idx < priorityTabs.length) prefetchTab(priorityTabs[idx++]);
      if (idx < priorityTabs.length) {
        handle = ric ? ric(pump, { timeout: 600 }) : setTimeout(pump, 100);
      }
    };
    handle = ric ? ric(pump, { timeout: 300 }) : setTimeout(pump, 150);
    return () => {
      cancelled = true;
      if (ric && cic && typeof handle === "number") cic(handle);
      else clearTimeout(handle as ReturnType<typeof setTimeout>);
    };
  }, [isApp]);

  const handleNavigateTab = (newTab: string) => {
    const stack = navStackRef.current;
    if (newTab !== stack[stack.length - 1]) {
      const nextStack = [...stack, newTab];
      navStackRef.current = nextStack;
      setTabHistory(nextStack.slice(0, -1));
      setActiveTab(newTab);
      if (typeof window !== "undefined") {
        window.history.pushState({ bidocsStack: nextStack }, "");
      }
    }
  };

  const handleBackNavigation = () => {
    if (tabHistory.length > 0 && typeof window !== "undefined") {
      window.history.back(); // popstate handler updates tab + stack
    } else if (activeTab !== "dashboard") {
      navStackRef.current = ["dashboard"];
      setActiveTab("dashboard");
    } else {
      handleSetAuthMode("landing");
    }
  };

  if (
    authMode !== "app" ||
    !currentUser ||
    !currentTenant
  ) {
    if (authMode === "register") {
      return (
        <RegisterPage
          onSwitchToLogin={() => handleSetAuthMode("login")}
          onBackToLanding={() => handleSetAuthMode("landing")}
        />
      );
    }
    if (authMode === "login") {
      return (
        <LoginPage
          onSwitchToRegister={() => handleSetAuthMode("register")}
          onBackToLanding={() => handleSetAuthMode("landing")}
        />
      );
    }
    return (
      <LandingWebsiteView
        onEnterApp={() => {
          if (currentUser && currentTenant) {
            handleSetAuthMode("app");
          } else {
            handleSetAuthMode(hasAccounts ? "login" : "register");
          }
        }}
        onLogin={() => handleSetAuthMode("login")}
        onRegister={() => handleSetAuthMode("register")}
      />
    );
  }

  return (
    <AppShell
      activeTab={activeTab}
      setActiveTab={handleNavigateTab}
      onPrefetchTab={prefetchTab}
      tabHistory={tabHistory}
      onBack={handleBackNavigation}
      onBackToLanding={() => handleSetAuthMode("landing")}
    >
      <VaultErrorBoundary
        key={activeTab}
        fallbackTitle={`${activeTab.replace("-", " ").toUpperCase()} Module View`}
      >
        <Suspense fallback={<div className="p-8 text-sm text-slate-400" role="status">Loading…</div>}>
        {activeTab === "dashboard" && (
          <DashboardView setActiveTab={handleNavigateTab} />
        )}
        {activeTab === "ai-commander" && (
          <BiDocsAiView onNavigateTab={handleNavigateTab} />
        )}
        {activeTab === "pow" && (
          <PowModal
            tenant={currentTenant}
            setActiveTab={handleNavigateTab}
            initialTab="matrix"
          />
        )}
        {activeTab === "opportunities" && (
          <OpportunityFinderView setActiveTab={handleNavigateTab} />
        )}
        {activeTab === "project-profile" && (
          <ProjectProfileView setActiveTab={handleNavigateTab} />
        )}
        {activeTab === "vault" && <DocumentVaultView />}
        {activeTab === "bids" && <BidPackageBuilderView />}
        {activeTab === "payments" && <PaymentDocumentsView />}
        {activeTab === "ledger" && <LedgerView />}
        {activeTab === "inventory" && <InventoryView />}
        {activeTab === "transport" && <TransportationView setActiveTab={handleNavigateTab} />}
        {activeTab === "crm" && <CrmView />}
        {activeTab === "audit-trail" && <AuditTrailView onNavigateTab={handleNavigateTab} />}
        {activeTab === "covers" && <PackagingCoversView />}
        {activeTab === "forms" && <FormsDirectoryView />}
        {activeTab === "profile" && <CompanyProfileView />}
        {activeTab === "settings" && <TenantSettingsView />}
        </Suspense>
      </VaultErrorBoundary>
    </AppShell>
  );
};

export function App() {
  return (
    <AuthProvider>
      <SyncProvider>
        <MainApp />
        <JamaiLegalAdvisor />
      </SyncProvider>
    </AuthProvider>
  );
}

export default App;
