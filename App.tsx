
import React from 'react';
import { useAppContext } from './context/AppContext';
import CaseManagementPage from './pages/CaseManagementPage';
import LongLegPlannerPage from './pages/LongLegPlannerPage';
import ValgusStressPlannerPage from './pages/ValgusStressPlannerPage';
import ShortLegPlannerPage from './pages/ShortLegPlannerPage';
import ShortLegAnalysisPage from './pages/ShortLegAnalysisPage';
import ShortLegSimulationPage from './pages/ShortLegSimulationPage';
import ValgusStressAnalysisResultsPage from './pages/ValgusStressAnalysisResultsPage';
import ValgusStressCoronalBalancingPage from './pages/ValgusStressCoronalBalancingPage';
import ValgusStressLaxityCheckPage from './pages/ValgusStressLaxityCheckPage';
import SimulationPage from './pages/SimulationPage';
import ReportPage from './pages/ReportPage';
import ResultAnalysisPage from './pages/ResultAnalysisPage';
import PastCaseResultPage from './pages/PastCaseResultPage';
import ValgusStressReportPage from './pages/ValgusStressReportPage';
import PastCaseValgusResultPage from './pages/PastCaseValgusResultPage';
import ShortLegPostOpVerificationPage from './pages/ShortLegPostOpVerificationPage';
import LongLegLaxityCheckPage from './pages/LongLegLaxityCheckPage';
import LongLegCoronalBalancingPage from './pages/LongLegCoronalBalancingPage';
import LongLegFunctionalTibialCutPage from './pages/LongLegFunctionalTibialCutPage';
import ValgusFunctionalTibialCutPage from './pages/ValgusFunctionalTibialCutPage';
import IntraOperativeValidationPage from './pages/IntraOperativeValidationPage';
import IntraOperativeCoronalBalancingPage from './pages/IntraOperativeCoronalBalancingPage';
import ValgusIntraOperativeValidationPage from './pages/ValgusIntraOperativeValidationPage';
import ValgusIntraOperativeCoronalBalancingPage from './pages/ValgusIntraOperativeCoronalBalancingPage';
import PreOpReportPage from './pages/PreOpReportPage';
import ValgusPreOpReportPage from './pages/ValgusPreOpReportPage';
import IntraOpInstructionsPage from './pages/IntraOpInstructionsPage';
import LoginPage from './pages/LoginPage';
import SuperAdminDashboard from './pages/SuperAdminDashboard';
import HospitalAdminDashboard from './pages/HospitalAdminDashboard';
import LogoutConfirmationModal from './components/LogoutConfirmationModal';
import { Capacitor } from '@capacitor/core';



const App: React.FC = () => {
    const {
        page,
        setPage,
        token,
        role,
        username,
        hospitalName,
        login,
        logout,
        isOffline,
        syncStatus,
        pendingSyncCount
    } = useAppContext();

    const [isLogoutModalOpen, setIsLogoutModalOpen] = React.useState(false);
    const [isBrowserOnline, setIsBrowserOnline] = React.useState(navigator.onLine);

    React.useEffect(() => {
        const handleOnline = () => setIsBrowserOnline(true);
        const handleOffline = () => setIsBrowserOnline(false);
        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);
        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
        };
    }, []);

    const handleConfirmLogout = () => {
        setIsLogoutModalOpen(false);
        logout();
    };

    const handleHomeClick = () => {
        setPage('case-management');
    };

    const renderContent = () => {
        // 1. Session check: if not authenticated, render Login Page
        if (!token) {
            return <LoginPage onLoginSuccess={login} />;
        }

        // 2. Super Admin Dashboard routing
        if (role === 'SUPERADMIN') {
            return <SuperAdminDashboard onLogout={() => setIsLogoutModalOpen(true)} />;
        }

        // 3. Hospital Admin Dashboard routing
        if (role === 'HOSPITAL_ADMIN') {
            return <HospitalAdminDashboard hospitalName={hospitalName || 'Clinic'} onLogout={() => setIsLogoutModalOpen(true)} />;
        }

        const renderPage = () => {
            switch (page) {
                case 'case-management':
                    return <CaseManagementPage />;
                case 'planner-long-leg':
                    return <LongLegPlannerPage />;
                case 'planner-valgus-stress':
                    return <ValgusStressPlannerPage />;
                case 'planner-short-leg':
                    return <ShortLegPlannerPage />;
                case 'short-leg-results-analysis':
                    return <ShortLegAnalysisPage />;
                case 'short-leg-simulation':
                    return <ShortLegSimulationPage />;
                case 'planner-valgus-stress-results':
                    return <ValgusStressAnalysisResultsPage />;
                case 'planner-valgus-stress-coronal-balancing':
                    return <ValgusStressCoronalBalancingPage />;
                case 'planner-valgus-stress-laxity-check':
                    return <ValgusStressLaxityCheckPage />;
                case 'planner-valgus-stress-report':
                    return <ValgusStressReportPage />;
                case 'planner-valgus-functional-tibial-cut':
                    return <ValgusFunctionalTibialCutPage />;
                case 'planner-long-leg-laxity-check':
                    return <LongLegLaxityCheckPage />;
                case 'planner-long-leg-coronal-balancing':
                    return <LongLegCoronalBalancingPage />;
                case 'planner-long-leg-functional-tibial-cut':
                    return <LongLegFunctionalTibialCutPage />;
                case 'intra-op-instructions':
                    return <IntraOpInstructionsPage />;
                case 'intra-operative-validation':
                    return <IntraOperativeValidationPage />;
                case 'intra-operative-coronal-balancing':
                    return <IntraOperativeCoronalBalancingPage />;
                case 'valgus-intra-operative-validation':
                    return <ValgusIntraOperativeValidationPage />;
                case 'valgus-intra-operative-coronal-balancing':
                    return <ValgusIntraOperativeCoronalBalancingPage />;
                case 'pre-op-report':
                    return <PreOpReportPage />;
                case 'valgus-pre-op-report':
                    return <ValgusPreOpReportPage />;
                case 'simulation':
                    return <SimulationPage />;
                case 'report':
                    return <ReportPage />;
                case 'results-analysis':
                    return <ResultAnalysisPage />;
                case 'past-case-result':
                    return <PastCaseResultPage />;
                case 'past-case-valgus-result':
                    return <PastCaseValgusResultPage />;
                case 'short-leg-post-op-verification':
                    return <ShortLegPostOpVerificationPage />;
                default:
                    return <CaseManagementPage />;
            }
        };

        return (
            <div className="h-screen flex flex-col">
                <header
                    className="relative z-50 flex items-center justify-between px-2 pb-2 border-b border-[#333333] shadow-md no-print bg-gradient-to-r from-[#1a1a1a] to-[#252525]"
                    style={{ paddingTop: Capacitor.isNativePlatform() ? 'max(1.8rem, env(safe-area-inset-top, 1.8rem))' : 'max(0.2rem, env(safe-area-inset-top, 0.2rem))' }}
                >
                    <div className="flex-1" />
                    <h1 className="text-4xl font-black text-[#E0E0E0] tracking-tighter drop-shadow-lg pointer-events-none select-none relative z-10">
                        ROBOTRIX<span className="text-[#6D282C]">+</span>
                    </h1>
                    <div className="flex-1 flex justify-end pr-3 gap-3">
                        {page !== 'case-management' && (
                            <button
                                onClick={handleHomeClick}
                                className="relative z-50 py-2 px-6 rounded-sm 
                                           bg-[#6D282C] border border-[#893338]
                                           shadow-[0_4px_20px_rgba(109,40,44,0.4)] 
                                           hover:bg-[#893338] hover:border-[#a04046] hover:shadow-[0_0_30px_rgba(109,40,44,0.6)]
                                           active:scale-[0.98]
                                           flex items-center justify-center transition-all duration-300 touch-manipulation select-none cursor-pointer"
                                title="Go to Home"
                                aria-label="Go to Home"
                            >
                                <span className="text-white font-bold tracking-widest select-none">HOME</span>
                            </button>
                        )}
                        {/* Offline / Sync Status Indicator */}
                        {(isOffline || syncStatus === 'syncing' || syncStatus === 'done') && (
                            <div className="flex items-center gap-2 bg-[#1e1e1e] border px-3.5 py-1.5 rounded-full relative z-50 mr-2" style={{
                                borderColor: isOffline ? 'rgba(180,83,9,0.3)' :
                                            syncStatus === 'syncing' ? 'rgba(59,130,246,0.3)' :
                                            'rgba(34,197,94,0.3)'
                            }}>
                                {isOffline && (
                                    <>
                                        <span className="inline-block w-2 h-2 rounded-full bg-amber-500 animate-pulse" />
                                        <span className="text-xs font-semibold text-amber-300">
                                            {isBrowserOnline ? 'Connecting...' : 'Offline'}
                                        </span>
                                        {pendingSyncCount > 0 && (
                                            <span className="text-amber-400/70 text-[10px] ml-1">
                                                ({pendingSyncCount})
                                            </span>
                                        )}
                                    </>
                                )}
                                {!isOffline && syncStatus === 'syncing' && (
                                    <>
                                        <svg className="animate-spin h-3.5 w-3.5 text-blue-400" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                                        </svg>
                                        <span className="text-xs font-semibold text-blue-300">Syncing...</span>
                                    </>
                                )}
                                {!isOffline && syncStatus === 'done' && (
                                    <>
                                        <span className="text-green-400 text-xs">✓</span>
                                        <span className="text-xs font-semibold text-green-300">Synced</span>
                                    </>
                                )}
                            </div>
                        )}
                        <div className="flex items-center gap-3 bg-[#1e1e1e] border border-[#333] px-3.5 py-1.5 rounded-full relative z-50">
                            <svg 
                                xmlns="http://www.w3.org/2000/svg" 
                                fill="none" 
                                viewBox="0 0 24 24" 
                                strokeWidth={2} 
                                stroke="#888888" 
                                className="w-4 h-4"
                            >
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z" />
                            </svg>
                            <span className="text-xs font-semibold text-[#E0E0E0] select-none tracking-wide">
                                {username}
                            </span>
                            <div className="w-[1px] h-3.5 bg-[#333]" />
                            <button
                                onClick={() => setIsLogoutModalOpen(true)}
                                className="text-[#888888] hover:text-[#6D282C] active:scale-[0.9] transition-all duration-300 cursor-pointer flex items-center justify-center"
                                title="Logout"
                                aria-label="Logout"
                            >
                                <svg 
                                    xmlns="http://www.w3.org/2000/svg" 
                                    fill="none" 
                                    viewBox="0 0 24 24" 
                                    strokeWidth={2} 
                                    stroke="currentColor" 
                                    className="w-4 h-4"
                                >
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15m3 0 3-3m0 0-3-3m3 3H9" />
                                </svg>
                            </button>
                        </div>
                    </div>
                </header>

                <div className="flex flex-1 min-h-0">
                    <main className="flex-1 p-1 md:p-1 overflow-y-auto lg:overflow-hidden relative flex flex-col min-h-0">
                        {renderPage()}
                    </main>
                </div>
            </div>
        );
    };

    return (
        <>
            {renderContent()}
            <LogoutConfirmationModal
                isOpen={isLogoutModalOpen}
                onClose={() => setIsLogoutModalOpen(false)}
                onConfirm={handleConfirmLogout}
                pendingSyncCount={pendingSyncCount}
                isOffline={isOffline}
            />
        </>
    );
};

export default App;
