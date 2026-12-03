
import React from 'react';
import { useAppContext } from '../context/AppContext';
import { getFemurType } from '../types';
import { printCurrentPage } from '../utils/printer';
import { formatDate } from '../utils/date';
import { isDisplayableImage } from '../utils/storage';

// Reusable Label-Value component with enhanced styling
const ReportItem: React.FC<{ label: string; value: string | number | undefined | null; highlight?: boolean }> = ({ label, value, highlight }) => (
    <div className={`flex justify-between items-center py-0.5 border-b border-[#333333] last:border-0 ${highlight ? 'bg-[#6D282C]/10 px-2 rounded -mx-2' : ''}`}>
        <span className="text-gray-500 font-medium text-sm">{label}</span>
        <span className={`text-base font-bold ${highlight ? 'text-[#ff8fa3]' : 'text-gray-100'}`}>{value ?? '--'}</span>
    </div>
);

// Reusable Card component for sections
const ReportCard: React.FC<{ title: string; children: React.ReactNode; className?: string }> = ({ title, children, className }) => (
    <div className={`relative bg-[#1a1a1a] border border-[#333333] rounded-xl overflow-hidden shadow-xl print-break-inside-avoid ${className}`}>
        <div className="absolute inset-0 bg-noise opacity-[0.02] pointer-events-none rounded-xl" />
        <div className="bg-[#252525] px-3 py-2 border-b border-[#333333] relative z-10">
            <h3 className="text-lg font-bold text-[#E0E0E0] uppercase tracking-wide">{title}</h3>
        </div>
        <div className="p-3 relative z-10">
            {children}
        </div>
    </div>
);

const getCpakType = (ahka: number, jlo: number): string => {
    let ahkaClass: 'varus' | 'neutral' | 'valgus';
    if (ahka < -2) ahkaClass = 'varus';
    else if (ahka > 2) ahkaClass = 'valgus';
    else ahkaClass = 'neutral';

    let jloClass: 'distal' | 'neutral' | 'proximal';
    if (jlo < 177) jloClass = 'distal';
    else if (jlo > 183) jloClass = 'proximal';
    else jloClass = 'neutral';

    if (jloClass === 'distal') {
        if (ahkaClass === 'varus') return '1';
        if (ahkaClass === 'neutral') return '2';
        return '3';
    }
    if (jloClass === 'neutral') {
        if (ahkaClass === 'varus') return '4';
        if (ahkaClass === 'neutral') return '5';
        return '6';
    }
    if (ahkaClass === 'varus') return '7';
    if (ahkaClass === 'neutral') return '8';
    return '9';
};

const ReportPage: React.FC = () => {
    const {
        patients,
        currentPatientId,
        plannerType,
        longLegCanvasDataUrl,
        longLegImageSrc,
        longLegResults,
        valgusCanvasDataUrl,
        valgusImageSrc,
        valgusResults,
        simAfterImage: longLegSimAfterImage,
        shortLegSimAfterImage,
        femurBoundary,
        tibiaBoundary,
        setPage,
        longLegCoronalBalancingResults,
        valgusCoronalBalancingResults,
        legSide,
        intraOpValidationData: longLegIntraOpValidationData,
        valgusIntraOpValidationData,
        intraOpCoronalBalancingData: longLegIntraOpCoronalData,
        valgusIntraOpCoronalBalancingData,
        longLegFunctionalCutDegree,
        valgusFunctionalCutDegree,
        lateralLaxity,
        implantThickness,
        appliedFemoralCutSim,
        appliedTibialCutSim,
        femoralCutSim,
        tibialCutSim
    } = useAppContext();

    const isShortLeg = plannerType === 'short-leg';
    const simAfterImage = isShortLeg ? shortLegSimAfterImage : longLegSimAfterImage;
    const intraOpValidationData = isShortLeg ? valgusIntraOpValidationData : longLegIntraOpValidationData;
    const intraOpCoronalBalancingData = isShortLeg ? valgusIntraOpCoronalBalancingData : longLegIntraOpCoronalData;
    const activeCanvasDataUrl = isShortLeg ? valgusCanvasDataUrl : longLegCanvasDataUrl;
    const activeImageSrc = isShortLeg ? valgusImageSrc : longLegImageSrc;
    const activeResults = isShortLeg ? valgusResults : longLegResults;
    const activeCoronalBalancingResults = isShortLeg ? valgusCoronalBalancingResults : longLegCoronalBalancingResults;
    const activeFunctionalCutDegree = isShortLeg ? valgusFunctionalCutDegree : longLegFunctionalCutDegree;
    const activeAma = isShortLeg ? 5 : (longLegResults.ama ?? 0);

    const preOpXray = isDisplayableImage(activeCanvasDataUrl)
        ? activeCanvasDataUrl
        : isDisplayableImage(activeImageSrc)
            ? activeImageSrc
            : null;
    const hasPreOpRef = !!(activeCanvasDataUrl || activeImageSrc);

    // Logic: Post-Op Simulation (Re-calculated for report)
    const nativeLDFA = activeResults.ldfa ?? 87;
    const nativeMPTA = activeResults.mpta ?? 87;
    const initialSimFemoralCut = activeCoronalBalancingResults.simFemoralCut ?? 3;
    const initialSimTibialCut = activeFunctionalCutDegree ?? 2;

    const simulatedLDFA = 90 - initialSimFemoralCut + activeAma;
    const simulatedMPTA = 90 - initialSimTibialCut;

    const simulatedAHKA = simulatedMPTA - simulatedLDFA;
    const simulatedJLO = simulatedMPTA + simulatedLDFA;
    const simulatedCPAK = getCpakType(simulatedAHKA, simulatedJLO);

    const patient = patients.find(p => p.id === currentPatientId);

    const handlePrint = () => {
        printCurrentPage('Robotrix_Report');
    };

    const getNumericFemoralCut = (): number | null => {
        const ldfa = activeResults.ldfa;
        if (ldfa !== null && ldfa !== undefined) {
            const targetLdfa = Math.min(ldfa, 92);
            let rawCut = Math.round((90 - targetLdfa) + activeAma);
            if (femurBoundary === 'basic') {
                rawCut = Math.max(3, Math.min(5, rawCut));
            } else {
                rawCut = Math.max(2, Math.min(6, rawCut));
            }
            return rawCut;
        }
        return activeCoronalBalancingResults.simFemoralCut ?? null;
    };

    const getFemoralCut = () => {
        const numericCut = getNumericFemoralCut();
        if (numericCut === null) return '--';
        return `${numericCut}° valgus cut`;
    };

    const getTibialCut = () => {
        const femCut = getNumericFemoralCut();
        if (femCut === null) return '--';
        let varusCut = Math.round(activeAma - femCut);
        if (tibiaBoundary === 'basic') {
            varusCut = Math.max(0, Math.min(2, varusCut));
        } else {
            varusCut = Math.max(0, Math.min(4, varusCut));
        }
        if (varusCut === 0) return '0° (neutral cut)';
        return `${varusCut}° varus cut`;
    };

    const displayFemoralCut = getFemoralCut();
    const displayTibialCut = getTibialCut();

    const finalFemoralVal = appliedFemoralCutSim ?? femoralCutSim;
    const finalTibialVal = appliedTibialCutSim ?? tibialCutSim;

    const displayFinalFemoralCut = (finalFemoralVal && finalFemoralVal > 0)
        ? `${finalFemoralVal}° valgus cut`
        : displayFemoralCut;

    const displayFinalTibialCut = (finalTibialVal !== null && finalTibialVal !== undefined && finalTibialVal > 0)
        ? `${finalTibialVal}° varus cut`
        : (finalTibialVal === 0 ? '0° (neutral cut)' : displayTibialCut);

    const thickness = implantThickness ?? 18;
    const preOpLaxity = intraOpCoronalBalancingData.additionalLaxity ?? 0;
    const targetLateralGap = thickness;
    const targetMedialGap = targetLateralGap - preOpLaxity; // 1 deg ≈ 1mm

    const finalLateralGap = targetLateralGap;
    const finalMedialGap = targetMedialGap;

    return (
        <div className="relative h-full flex flex-col overflow-hidden bg-gradient-to-br from-[#1E1E1E] to-[#121212]">
            {/* Cinematic Lighting */}
            <div className="fixed top-[-30%] left-1/2 transform -translate-x-1/2 w-[80vw] h-[80vw] bg-cyan-900/5 rounded-full blur-[150px] pointer-events-none" />
            <div className="fixed top-[-10%] left-1/2 transform -translate-x-1/2 w-[40vw] h-[40vw] bg-white/3 rounded-full blur-[100px] pointer-events-none" />

            {/* Header */}
            <div className="flex justify-between items-center no-print px-4 pt-1 relative z-10 shrink-0">
                <h2 className="text-3xl font-extrabold text-[#E0E0E0] tracking-tight uppercase">POST – OP Surgical Report</h2>
            </div>

            {/* Scrollable Content */}
            <div id="report-content" className="space-y-8 flex-grow px-4 py-4 relative z-10 overflow-y-auto min-h-0">

                {/* Patient Info Card - Full Width */}
                {patient && (
                    <ReportCard title="Patient Details" className="border-t-4 border-t-[#6D282C]">
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-2">
                            <div>
                                <p className="text-gray-500 text-xs uppercase font-bold tracking-wider">Patient Name</p>
                                <p className="text-xl font-bold text-white mt-0.5 print-text-black">{patient.firstName} {patient.lastName}</p>
                            </div>
                            <div>
                                <p className="text-gray-500 text-xs uppercase font-bold tracking-wider">ID / Case Number</p>
                                <p className="text-lg text-gray-200 mt-0.5">{patient.pid || patient.id}</p>
                            </div>
                            <div>
                                <p className="text-gray-500 text-xs uppercase font-bold tracking-wider">Date</p>
                                <p className="text-base text-gray-200 mt-0.5">{formatDate(patient.date)}</p>
                            </div>
                            <div>
                                <p className="text-gray-500 text-xs uppercase font-bold tracking-wider">Surgical Side</p>
                                <div className="inline-block mt-0.5 px-3 py-0.5 rounded bg-[#6D282C]/30 border border-[#6D282C] text-red-200 font-bold text-base uppercase">
                                    {legSide} Leg
                                </div>
                            </div>
                        </div>
                    </ReportCard>
                )}

                {/* Main Content Grid */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 print-grid-2">

                    {/* Left Col: Analysis */}
                    <ReportCard title="Pre-Operative Analysis" className="h-full border-t-4 border-t-[#6D282C]">
                        <div className="space-y-1">
                            <ReportItem label="Femur Type" value={activeResults.femurType || getFemurType(activeResults.ldfa)} highlight />
                            <ReportItem label="JLO Type" value={(activeResults as any).jloType} highlight />
                            <ReportItem label="CPAK Classification" value={`CPAK ${activeResults.cpak}`} highlight />
                            <div className="py-1"></div>
                            <ReportItem label="mHKA (Mechanical Axis)" value={`${activeResults.mhka?.toFixed(1) ?? '--'}°`} />
                            <ReportItem label="aHKA (Arithmetic HKA)" value={`${activeResults.ahka?.toFixed(1) ?? '--'}°`} />
                            <ReportItem label="LDFA (Lateral Distal Femoral Angle)" value={`${activeResults.ldfa?.toFixed(1) ?? '--'}°`} />
                            <ReportItem label="MPTA (Medial Proximal Tibial Angle)" value={`${activeResults.mpta?.toFixed(1) ?? '--'}°`} />
                            <ReportItem label="JLO (Joint Line Obliquity)" value={`${activeResults.jlo?.toFixed(1) ?? '--'}°`} />
                        </div>
                    </ReportCard>

                    {/* Right Col: Surgical Plan */}
                    <ReportCard title="Surgical Decision Matrix" className="h-full border-t-4 border-t-[#6D282C]">
                        <div className="space-y-2">
                            <div className="bg-[#252525] p-2 rounded-lg border border-[#333333]">
                                <p className="text-xs text-gray-500 font-bold uppercase mb-1">Matrix Selection</p>
                                <div className="flex justify-between gap-2">
                                    <div className="flex-1 text-center bg-black/30 p-1 rounded">
                                        <p className="text-[0.625rem] text-gray-500">Femur</p>
                                        <p className="text-sm text-[#ff8fa3] font-bold capitalize">{femurBoundary ?? 'Expanded'} Matrix</p>
                                    </div>
                                    <div className="flex-1 text-center bg-black/30 p-1 rounded">
                                        <p className="text-[0.625rem] text-gray-500">Tibia</p>
                                        <p className="text-sm text-[#ff8fa3] font-bold capitalize">{tibiaBoundary ?? 'Expanded'} Matrix</p>
                                    </div>
                                </div>
                            </div>

                            <div className="bg-[#252525] p-2 rounded-lg border border-[#333333]">
                                <p className="text-xs text-gray-500 font-bold uppercase mb-1">Coronal Balancing Data</p>
                                <div className="space-y-1">
                                    <ReportItem label="Minimum Composite Implant thickness (Lateral Gap)" value={`${finalLateralGap} mm`} />
                                    <ReportItem label="Anticipated Medial Gap" value={`${finalMedialGap} mm`} />
                                </div>
                            </div>

                            <div className="space-y-2 mt-1">
                                <div className="flex items-center justify-between p-2 bg-[#6D282C]/20 border border-[#6D282C]/50 rounded-lg">
                                    <span className="text-gray-400 text-sm font-medium">Recommended Femoral Cut</span>
                                    <span className="text-xl font-extrabold text-[#ff8fa3]">{displayFemoralCut}</span>
                                </div>
                                <div className="flex items-center justify-between p-2 bg-[#6D282C]/20 border border-[#6D282C]/50 rounded-lg">
                                    <span className="text-gray-400 text-sm font-medium">Recommended Tibial Cut</span>
                                    <span className="text-xl font-extrabold text-[#ff8fa3]">{displayTibialCut}</span>
                                </div>
                            </div>
                        </div>
                    </ReportCard>
                </div>

                {/* Explicit Page Break */}
                <div className="print-break-before w-full h-0"></div>

                {/* Simulation Section - Full Width */}
                {(simAfterImage || hasPreOpRef) && (
                    <ReportCard title="Surgical Simulation" className="border-t-4 border-t-[#6D282C]">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 print-grid-2">
                            {/* Pre-Op Image */}
                            <div className="flex flex-col">
                                <div className="bg-black border-2 border-[#333333] rounded-lg overflow-hidden flex items-center justify-center p-2 relative h-[18.75rem] print-image-container">
                                    <span className="absolute top-2 left-2 bg-black/70 text-white px-2 py-0.5 rounded text-xs font-bold border border-[#333333] z-10 print-badge">PRE-OP</span>
                                    {preOpXray ? (
                                        <img src={preOpXray} className="w-full h-full object-contain" alt="Pre-Op Xray" />
                                    ) : hasPreOpRef ? (
                                        <p className="text-yellow-500 text-xs text-center p-2 font-medium">X-ray unavailable offline</p>
                                    ) : <p className="text-gray-500 text-sm">No Image</p>}
                                </div>
                            </div>

                            {/* Simulation Image with Final Cuts chosen mentioned inside on the side */}
                            <div className="flex flex-col">
                                <div className="bg-black border-2 border-[#6D282C] rounded-lg overflow-hidden flex items-center justify-between p-2 relative h-[18.75rem] print-image-container">
                                    <span className="absolute top-2 left-2 bg-[#6D282C] text-white px-2 py-0.5 rounded text-xs font-bold border border-[#893338] z-10 print-badge">SIMULATION</span>
                                    
                                    {/* Simulation Image */}
                                    <div className="flex-1 h-full flex items-center justify-center min-w-0">
                                        {isDisplayableImage(simAfterImage) ? (
                                            <img src={simAfterImage} className="max-w-full h-full object-contain" alt="Post-Op Simulation" />
                                        ) : simAfterImage ? (
                                            <p className="text-yellow-500 text-xs text-center p-2 font-medium">Simulation unavailable offline</p>
                                        ) : <p className="text-gray-500 text-sm">No Simulation</p>}
                                    </div>

                                    {/* Final Cuts Mentioned inside the simulation box on the side */}
                                    <div className="w-44 sm:w-48 shrink-0 flex flex-col justify-center space-y-2 pl-2 pr-1 z-10">
                                        <div className="p-2 bg-[#6D282C]/20 border border-[#6D282C]/50 rounded-lg text-left">
                                            <p className="text-[11px] text-gray-400 font-medium">Femoral Cut Chosen</p>
                                            <p className="text-sm font-extrabold text-[#ff8fa3] mt-0.5">{displayFinalFemoralCut}</p>
                                        </div>
                                        <div className="p-2 bg-[#6D282C]/20 border border-[#6D282C]/50 rounded-lg text-left">
                                            <p className="text-[11px] text-gray-400 font-medium">Tibial Cut Chosen</p>
                                            <p className="text-sm font-extrabold text-[#ff8fa3] mt-0.5">{displayFinalTibialCut}</p>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </ReportCard>
                )}

                {/* Intra-Operative Actual Values - Full Width */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 print-grid-2">
                    <ReportCard title="INTRA OPERATIVE ACTUAL VALUES" className="border-t-4 border-t-[#6D282C] h-full">
                        <div className="space-y-4">
                            <div>
                                <p className="text-gray-500 text-xs font-black uppercase tracking-widest mb-2">Coronal Balancing Data</p>
                                <div className="space-y-1">
                                    <ReportItem label="Mes. Lateral Gap" value={`${intraOpValidationData.lateralGap}mm`} />
                                    <ReportItem label="Mes. Medial Gap" value={`${intraOpValidationData.medialGap}mm`} />
                                    <ReportItem label="Mes. Tibial Width" value={`${intraOpValidationData.tibiaWidth}mm`} />
                                </div>
                            </div>

                            <div className="flex items-center justify-between p-2 bg-[#6D282C]/20 border border-[#6D282C]/50 rounded-lg">
                                <span className="text-gray-400 text-sm font-medium">Revised Functional Tibia cut</span>
                                <span className="text-lg font-extrabold text-[#ff8fa3]">{activeFunctionalCutDegree ?? 0}° varus cut</span>
                            </div>
                        </div>
                    </ReportCard>

                    <ReportCard title="SURGICAL DECISION MATRIX" className="border-t-4 border-t-[#6D282C] h-full">
                        <div className="space-y-4">
                            {/* Lateral Laxity */}
                            <div>
                                <p className="text-gray-500 text-xs font-black uppercase tracking-widest mb-2">Lateral laxity</p>
                                <div className="flex gap-2">
                                    <div className="flex-1 bg-[#252525] border border-[#333333] rounded-lg p-2 text-center">
                                        <p className="text-[0.625rem] text-gray-500 uppercase font-bold tracking-wider mb-1">Laxity Level</p>
                                        <p className="text-sm font-bold text-[#ff8fa3]">{lateralLaxity ?? 'Not checked'}</p>
                                    </div>
                                    <div className="flex-1 bg-[#252525] border border-[#333333] rounded-lg p-2 text-center">
                                        <p className="text-[0.625rem] text-gray-500 uppercase font-bold tracking-wider mb-1">Laxity Applied</p>
                                        <p className="text-sm font-bold text-white">{intraOpCoronalBalancingData.additionalLaxity}°</p>
                                    </div>
                                </div>
                            </div>

                            {/* Coronal Balancing Achieved */}
                            <div>
                                <p className="text-gray-500 text-xs font-black uppercase tracking-widest mb-2">Coronal Balancing Achieved</p>
                                <div className="space-y-1">
                                    <ReportItem label="Lateral Gap" value={`${Number(finalLateralGap) + intraOpCoronalBalancingData.additionalFemurCut + intraOpCoronalBalancingData.additionalTibiaCut + intraOpCoronalBalancingData.additionalLaxity}mm`} />
                                    <ReportItem label="Target Medial Gap" value={`${finalMedialGap + intraOpCoronalBalancingData.additionalFemurCut + intraOpCoronalBalancingData.additionalTibiaCut}mm`} />
                                </div>
                            </div>
                        </div>
                    </ReportCard>
                </div>
            </div>

            {/* Fixed Bottom Buttons */}
            <div className="mt-1 flex justify-between px-2 pb-2 relative z-10 shrink-0 no-print">
                {/* PRE OP - Left with left arrow */}
                <button
                    onClick={() => setPage(isShortLeg ? 'short-leg-results-analysis' : 'results-analysis')}
                    className="group relative py-2 px-4 bg-[#252525] border border-[#444444] rounded-sm 
                               shadow-[0_4px_15px_rgba(0,0,0,0.3)] 
                               transition-all duration-300 ease-out
                               hover:bg-[#333333] hover:border-[#555555] hover:shadow-[0_0_20px_rgba(109,40,44,0.2)]
                               active:scale-[0.98] flex items-center"
                >
                    <div className="absolute inset-0 bg-noise opacity-[0.05] pointer-events-none" />
                    <span className="relative flex items-center gap-2 text-sm font-bold text-gray-200 tracking-wider group-hover:text-white">
                        {/* <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                            <path fillRule="evenodd" d="M9.707 16.707a1 1 0 01-1.414 0l-6-6a1 1 0 010-1.414l6-6a1 1 0 011.414 1.414L5.414 9H17a1 1 0 110 2H5.414l4.293 4.293a1 1 0 010 1.414z" clipRule="evenodd" />
                        </svg> */}
                        PRE OP
                    </span>
                    <div className="absolute top-0 left-0 w-1.5 h-1.5 border-t border-l border-gray-600 transition-colors group-hover:border-[#6D282C]/50" />
                    <div className="absolute bottom-0 right-0 w-1.5 h-1.5 border-b border-r border-gray-600 transition-colors group-hover:border-[#6D282C]/50" />
                </button>

                {/* PRINT REPORT - Center */}
                <button
                    id="print-report-btn"
                    onClick={handlePrint}
                    className="group relative py-2 px-6 bg-[#6D282C] border border-[#893338] rounded-sm 
                               shadow-[0_4px_20px_rgba(109,40,44,0.4)] 
                               transition-all duration-300 ease-out
                               hover:bg-[#893338] hover:border-[#a04046] hover:shadow-[0_0_30px_rgba(109,40,44,0.6)]
                               active:scale-[0.98] flex items-center space-x-2"
                >
                    <div className="absolute inset-0 bg-noise opacity-[0.1] pointer-events-none" />
                    <svg xmlns="http://www.w3.org/2000/svg" className="relative h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                    </svg>
                    <span className="relative text-sm font-bold text-white tracking-widest">PRINT REPORT</span>
                    <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-[#ff8fa3]/30 transition-colors group-hover:border-white/50" />
                    <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-[#ff8fa3]/30 transition-colors group-hover:border-white/50" />
                </button>

                {/* INTRA OP - Right with right arrow */}
                <button
                    onClick={() => setPage('intra-operative-validation')}
                    className="group relative py-2 px-6 bg-[#6D282C] border border-[#893338] rounded-sm 
                               shadow-[0_4px_20px_rgba(109,40,44,0.4)] 
                               transition-all duration-300 ease-out
                               hover:bg-[#893338] hover:border-[#a04046] hover:shadow-[0_0_30px_rgba(109,40,44,0.6)]
                               active:scale-[0.98] flex items-center"
                >
                    <div className="absolute inset-0 bg-noise opacity-[0.1] pointer-events-none" />
                    <span className="relative flex items-center gap-2 text-sm font-bold text-white tracking-widest">
                        INTRA OP
                        {/* <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                            <path fillRule="evenodd" d="M10.293 3.293a1 1 0 011.414 0l6 6a1 1 0 010 1.414l-6 6a1 1 0 01-1.414-1.414L14.586 11H3a1 1 0 110-2h11.586l-4.293-4.293a1 1 0 010-1.414z" clipRule="evenodd" />
                        </svg> */}
                    </span>
                    <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-[#ff8fa3]/30 transition-colors group-hover:border-white/50" />
                    <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-[#ff8fa3]/30 transition-colors group-hover:border-white/50" />
                </button>
            </div>
        </div>
    );
};

export default ReportPage;
