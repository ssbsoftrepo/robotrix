import React, { useRef, useEffect, useState, useCallback, useMemo } from 'react';
import { useAppContext } from '../context/AppContext';
import { Landmarks, LegSide, Point } from '../types';
import { CpakSimulationGraph } from '../components/CpakSimulationGraph';
import { isDisplayableImage } from '../utils/storage';

const VCA_DEGREES = 5;

const computeMechanicalTopPoint = (
    kneeCenter: Point,
    femurAnatomicAxisPoint: Point,
    legSide: LegSide
): Point => {
    const dx = femurAnatomicAxisPoint.x - kneeCenter.x;
    const dy = femurAnatomicAxisPoint.y - kneeCenter.y;
    const currentAngle = Math.atan2(dy, dx);
    const offsetRad = (VCA_DEGREES * Math.PI) / 180;
    const newAngle = legSide === 'left'
        ? currentAngle - offsetRad
        : currentAngle + offsetRad;
    const length = Math.sqrt(dx * dx + dy * dy);
    return {
        x: kneeCenter.x + length * Math.cos(newAngle),
        y: kneeCenter.y + length * Math.sin(newAngle),
    };
};

// Component to display the original Short Leg X-ray with mechanical axis line
const ShortLegHKAView: React.FC = () => {
    const { valgusImageSrc, valgusLandmarks, valgusCanvasDataUrl, legSide } = useAppContext();
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        if (!isDisplayableImage(valgusImageSrc) || !canvasRef.current || !isDisplayableImage(valgusCanvasDataUrl)) return;

        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const xrayImg = new Image();
        xrayImg.crossOrigin = "anonymous";
        xrayImg.src = valgusImageSrc;

        xrayImg.onload = () => {
            const refImg = new Image();
            refImg.src = valgusCanvasDataUrl;
            refImg.onload = () => {
                const parent = canvas.parentElement;
                if (!parent) return;

                const width = parent.clientWidth;
                const height = parent.clientHeight;
                const aspect = xrayImg.naturalWidth / xrayImg.naturalHeight;

                let drawWidth = width;
                let drawHeight = width / aspect;

                if (drawHeight > height) {
                    drawHeight = height;
                    drawWidth = height * aspect;
                }

                canvas.width = drawWidth;
                canvas.height = drawHeight;

                ctx.drawImage(xrayImg, 0, 0, drawWidth, drawHeight);

                const scale = drawWidth / refImg.width;
                const { femurAnatomicAxisPoint, kneeCenter, tibiaMechanicalAxisPoint } = valgusLandmarks;
                if (femurAnatomicAxisPoint && kneeCenter && tibiaMechanicalAxisPoint) {
                    const mechTop = computeMechanicalTopPoint(kneeCenter, femurAnatomicAxisPoint, legSide);

                    ctx.strokeStyle = '#ff8fa3';
                    ctx.lineWidth = 3;
                    ctx.beginPath();
                    ctx.moveTo(mechTop.x * scale, mechTop.y * scale);
                    ctx.lineTo(kneeCenter.x * scale, kneeCenter.y * scale);
                    ctx.lineTo(tibiaMechanicalAxisPoint.x * scale, tibiaMechanicalAxisPoint.y * scale);
                    ctx.stroke();

                    [mechTop, kneeCenter, tibiaMechanicalAxisPoint].forEach(p => {
                        ctx.beginPath();
                        ctx.arc(p.x * scale, p.y * scale, 4, 0, Math.PI * 2);
                        ctx.fillStyle = '#ff8fa3';
                        ctx.fill();
                    });
                }
            };
        };
    }, [valgusImageSrc, valgusLandmarks, valgusCanvasDataUrl, legSide]);

    if (!valgusImageSrc) return null;
    if (!isDisplayableImage(valgusImageSrc)) {
        return (
            <div className="relative bg-[#1a1a1a] border border-[#333333] p-2 rounded-lg flex flex-col items-center justify-center h-full min-h-0 overflow-hidden text-center">
                <p className="text-yellow-500 font-bold text-sm">X-ray unavailable offline</p>
            </div>
        );
    }

    return (
        <div className="relative bg-[#1a1a1a] border border-[#333333] p-2 rounded-lg flex flex-col items-center h-full min-h-0 overflow-hidden">
            <div className="absolute inset-0 bg-noise opacity-[0.02] pointer-events-none rounded-lg" />
            <h3 className="text-gray-400 font-semibold mb-1 text-base relative z-10 shrink-0 uppercase">Pre-Op Alignment</h3>
            <div className="w-full flex-grow flex items-center justify-center bg-black rounded overflow-hidden relative z-10 min-h-0">
                <canvas ref={canvasRef} className="max-w-full max-h-full object-contain" />
            </div>
        </div>
    );
};

const ShortLegSimulationPage: React.FC = () => {
    const {
        valgusImageSrc,
        valgusLandmarks,
        valgusCanvasDataUrl,
        setShortLegSimAfterImage,
        legSide,
        setPage,
        setPreviousPage,
        valgusResults,
        femurBoundary,
        tibiaBoundary,
        femoralCutSim, setFemoralCutSim,
        tibialCutSim, setTibialCutSim,
        appliedFemoralCutSim, setAppliedFemoralCutSim,
        appliedTibialCutSim, setAppliedTibialCutSim,
        valgusCoronalBalancingResults,
        valgusFunctionalCutDegree,
        setPlannerType
    } = useAppContext();

    const canvasRef = useRef<HTMLCanvasElement>(null);
    const offscreenCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const originalScaledLandmarksRef = useRef<Landmarks>({});

    const [isLoaded, setIsLoaded] = useState(false);

    const isSplitView = false;
    const [centerlineX, setCenterlineX] = useState(300);
    const [isDraggingCenterline, setIsDraggingCenterline] = useState(false);

    useEffect(() => {
        setPlannerType('short-leg');
    }, [setPlannerType]);

    const getBoundaryAdjustedValues = useCallback(() => {
        const initialFemoral = valgusCoronalBalancingResults.simFemoralCut ?? 3;
        const initialTibial = valgusFunctionalCutDegree ?? 0;
        return { initialFemoral, initialTibial };
    }, [valgusCoronalBalancingResults.simFemoralCut, valgusFunctionalCutDegree]);

    const prevBoundaryRef = useRef<{ femur: string | null, tibia: string | null }>({ femur: null, tibia: null });
    const prevInitialRef = useRef<{ femoral: number | null, tibial: number | null }>({ femoral: null, tibial: null });

    useEffect(() => {
        const { initialFemoral, initialTibial } = getBoundaryAdjustedValues();

        const isFirstLoad = prevBoundaryRef.current.femur === null;
        const hasBoundaryChanged = !isFirstLoad && (prevBoundaryRef.current.femur !== femurBoundary || prevBoundaryRef.current.tibia !== tibiaBoundary);
        const hasInitialChanged = !isFirstLoad && (prevInitialRef.current.femoral !== initialFemoral || prevInitialRef.current.tibial !== initialTibial);

        prevBoundaryRef.current = { femur: femurBoundary, tibia: tibiaBoundary };
        prevInitialRef.current = { femoral: initialFemoral, tibial: initialTibial };

        if (femoralCutSim === null || tibialCutSim === null || hasBoundaryChanged || hasInitialChanged) {
            setFemoralCutSim(initialFemoral);
            setTibialCutSim(initialTibial);
            setAppliedFemoralCutSim(initialFemoral);
            setAppliedTibialCutSim(initialTibial);

            if (canvasRef.current && (hasBoundaryChanged || hasInitialChanged || femoralCutSim === null || tibialCutSim === null)) {
                setCenterlineX(canvasRef.current.width / 2);
            }
        }
    }, [getBoundaryAdjustedValues, femurBoundary, tibiaBoundary, femoralCutSim, tibialCutSim, setFemoralCutSim, setTibialCutSim, setAppliedFemoralCutSim, setAppliedTibialCutSim]);

    useEffect(() => {
        if (femoralCutSim !== null) setAppliedFemoralCutSim(femoralCutSim);
    }, [femoralCutSim, setAppliedFemoralCutSim]);

    useEffect(() => {
        if (tibialCutSim !== null) setAppliedTibialCutSim(tibialCutSim);
    }, [tibialCutSim, setAppliedTibialCutSim]);

    const resetSimulation = useCallback(() => {
        const { initialFemoral, initialTibial } = getBoundaryAdjustedValues();
        setFemoralCutSim(initialFemoral);
        setTibialCutSim(initialTibial);
        setAppliedFemoralCutSim(initialFemoral);
        setAppliedTibialCutSim(initialTibial);
        if (canvasRef.current) {
            setCenterlineX(canvasRef.current.width / 2);
        }
    }, [getBoundaryAdjustedValues, setFemoralCutSim, setTibialCutSim, setAppliedFemoralCutSim, setAppliedTibialCutSim]);

    const postOpMHKAStr = useMemo(() => {
        if (appliedFemoralCutSim === null || appliedTibialCutSim === null) return '--';
        const femur = appliedFemoralCutSim ?? 0;
        const tibia = appliedTibialCutSim ?? 0;
        const result = femur - tibia - VCA_DEGREES;
        if (result < 0) return `${Math.abs(result).toFixed(1)}° varus`;
        if (result > 0) return `${result.toFixed(1)}° valgus`;
        return '0° neutral';
    }, [appliedFemoralCutSim, appliedTibialCutSim]);

    const draw = useCallback(() => {
        const canvas = canvasRef.current;
        const offscreenCanvas = offscreenCanvasRef.current;
        if (!canvas || !offscreenCanvas || !isLoaded || Object.keys(originalScaledLandmarksRef.current).length === 0) return;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const originalLandmarks = originalScaledLandmarksRef.current;
        const { femurAnatomicAxisPoint: origAnatomic, kneeCenter: originalKnee, tibiaMechanicalAxisPoint: originalAnkle } = originalLandmarks;
        if (!origAnatomic || !originalKnee || !originalAnkle) return;

        const originalHip = computeMechanicalTopPoint(originalKnee, origAnatomic, legSide);
        const lateralDirection = legSide === 'left' ? 1 : -1;
        const hipPivotAngle = appliedFemoralCutSim ?? 0;
        const anklePivotAngle = appliedTibialCutSim ?? 0;

        const femoralRad = hipPivotAngle * (Math.PI / 180);
        const dxFemoral = Math.abs(originalKnee.y - originalHip.y) * Math.tan(femoralRad);

        const tibialRad = anklePivotAngle * (Math.PI / 180);
        const dxTibial = Math.abs(originalAnkle.y - originalKnee.y) * Math.tan(tibialRad);

        const totalDx = (-dxFemoral + dxTibial) * lateralDirection;
        const newKnee = { x: originalKnee.x + totalDx, y: originalKnee.y };

        const warpedCanvas = document.createElement('canvas');
        warpedCanvas.width = canvas.width;
        warpedCanvas.height = canvas.height;
        const warpedCtx = warpedCanvas.getContext('2d');
        if (!warpedCtx) return;

        const allX = Object.values(originalLandmarks).map((p: Point) => p.x);
        const padding = 75;
        const legMinX = Math.max(0, Math.min(...allX) - padding);
        const legMaxX = Math.min(canvas.width, Math.max(...allX) + padding);
        const legWidth = legMaxX - legMinX;

        const topY = Math.min(originalHip.y, originalKnee.y);
        const bottomY = Math.max(originalAnkle.y, originalKnee.y);

        warpedCtx.drawImage(offscreenCanvas, 0, 0, legMinX, canvas.height, 0, 0, legMinX, canvas.height);
        warpedCtx.drawImage(offscreenCanvas, legMaxX, 0, canvas.width - legMaxX, canvas.height, legMaxX, 0, canvas.width - legMaxX, canvas.height);
        warpedCtx.drawImage(offscreenCanvas, legMinX, 0, legWidth, topY, legMinX, 0, legWidth, topY);
        warpedCtx.drawImage(offscreenCanvas, legMinX, bottomY, legWidth, canvas.height - bottomY, legMinX, bottomY, legWidth, canvas.height - bottomY);

        for (let y = Math.floor(topY); y < Math.floor(originalKnee.y); y++) {
            const t = (y - topY) / Math.max(1, originalKnee.y - topY);
            const shiftX = (newKnee.x - originalKnee.x) * t;
            warpedCtx.drawImage(offscreenCanvas, legMinX, y, legWidth, 1, legMinX + shiftX, y, legWidth, 1);
        }
        for (let y = Math.floor(originalKnee.y); y < Math.floor(bottomY); y++) {
            const t = 1 - ((y - originalKnee.y) / Math.max(1, bottomY - originalKnee.y));
            const shiftX = (newKnee.x - originalKnee.x) * t;
            warpedCtx.drawImage(offscreenCanvas, legMinX, y, legWidth, 1, legMinX + shiftX, y, legWidth, 1);
        }

        ctx.clearRect(0, 0, canvas.width, canvas.height);
        const operatedSide: 'left' | 'right' = legSide === 'left' ? 'right' : 'left';

        if (isSplitView) {
            if (operatedSide === 'right') {
                ctx.drawImage(offscreenCanvas, 0, 0, centerlineX, canvas.height, 0, 0, centerlineX, canvas.height);
                ctx.drawImage(warpedCanvas, centerlineX, 0, canvas.width - centerlineX, canvas.height, centerlineX, 0, canvas.width - centerlineX, canvas.height);
            } else {
                ctx.drawImage(warpedCanvas, 0, 0, centerlineX, canvas.height, 0, 0, centerlineX, canvas.height);
                ctx.drawImage(offscreenCanvas, centerlineX, 0, canvas.width - centerlineX, canvas.height, centerlineX, 0, canvas.width - centerlineX, canvas.height);
            }
        } else {
            ctx.drawImage(warpedCanvas, 0, 0);
        }

        const drawOverlay = (context: CanvasRenderingContext2D) => {
            context.strokeStyle = 'rgba(255, 143, 163, 0.9)';
            context.fillStyle = 'rgba(255, 143, 163, 0.9)';
            context.lineWidth = 3;
            context.beginPath();
            context.moveTo(originalHip.x, originalHip.y);
            context.lineTo(newKnee.x, newKnee.y);
            context.lineTo(originalAnkle.x, originalAnkle.y);
            context.stroke();
            [originalHip, newKnee, originalAnkle].forEach(p => {
                context.beginPath(); context.arc(p.x, p.y, 6, 0, Math.PI * 2); context.fill();
            });
        };

        if (isSplitView) {
            ctx.save();
            if (operatedSide === 'right') ctx.rect(centerlineX, 0, canvas.width - centerlineX, canvas.height);
            else ctx.rect(0, 0, centerlineX, canvas.height);
            ctx.clip();
            drawOverlay(ctx);
            ctx.restore();
        } else {
            drawOverlay(ctx);
        }

        if (isSplitView) {
            ctx.strokeStyle = 'rgba(109, 40, 44, 0.9)';
            ctx.lineWidth = 4;
            ctx.beginPath();
            ctx.moveTo(centerlineX, 0);
            ctx.lineTo(centerlineX, canvas.height);
            ctx.stroke();
        }
    }, [appliedFemoralCutSim, appliedTibialCutSim, legSide, isLoaded, centerlineX, isSplitView]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || !isDisplayableImage(valgusImageSrc)) { setIsLoaded(false); return; }

        const mainImage = new Image();
        mainImage.crossOrigin = "anonymous";
        mainImage.src = valgusImageSrc;
        setIsLoaded(false);

        mainImage.onload = () => {
            const container = canvas.parentElement;
            if (!container) return;
            const ar = mainImage.naturalWidth / mainImage.naturalHeight;
            let newWidth = container.clientWidth;
            let newHeight = newWidth / ar;

            const maxHeight = container.clientHeight;
            if (newHeight > maxHeight) {
                newHeight = maxHeight; newWidth = newHeight * ar;
            }
            canvas.width = newWidth;
            canvas.height = newHeight;
            setCenterlineX(newWidth / 2);

            const offscreen = document.createElement('canvas');
            offscreen.width = newWidth;
            offscreen.height = newHeight;
            offscreen.getContext('2d')?.drawImage(mainImage, 0, 0, newWidth, newHeight);
            offscreenCanvasRef.current = offscreen;

            const getScaledLandmarks = (plannerCanvas: HTMLImageElement) => {
                const plannerCanvasWidth = plannerCanvas.width;
                const scale = newWidth / plannerCanvasWidth;
                const scaledLandmarks: Landmarks = {};
                for (const key in valgusLandmarks) {
                    scaledLandmarks[key] = {
                        x: valgusLandmarks[key].x * scale,
                        y: valgusLandmarks[key].y * scale,
                    };
                }
                return scaledLandmarks;
            };

            if (valgusCanvasDataUrl && Object.keys(valgusLandmarks).length > 0) {
                const plannerCanvasImage = new Image();
                plannerCanvasImage.src = valgusCanvasDataUrl;
                plannerCanvasImage.onload = () => {
                    originalScaledLandmarksRef.current = getScaledLandmarks(plannerCanvasImage);
                    setIsLoaded(true);
                };
            } else {
                originalScaledLandmarksRef.current = { ...valgusLandmarks };
                setIsLoaded(true);
            }
        };
    }, [valgusImageSrc, valgusCanvasDataUrl, valgusLandmarks]);

    useEffect(() => {
        if (isLoaded) {
            draw();
        }
    }, [isLoaded, draw]);

    useEffect(() => {
        return () => {
            if (canvasRef.current) {
                setShortLegSimAfterImage(canvasRef.current.toDataURL('image/png'));
            }
        };
    }, [setShortLegSimAfterImage]);

    const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left;
        if (isSplitView && Math.abs(x - centerlineX) < 10) {
            setIsDraggingCenterline(true);
        }
    };

    const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
        if (isDraggingCenterline) {
            e.currentTarget.style.cursor = 'ew-resize';
            return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left;
        if (isSplitView && Math.abs(x - centerlineX) < 10) {
            e.currentTarget.style.cursor = 'ew-resize';
        } else {
            e.currentTarget.style.cursor = 'default';
        }
    };

    const handleWindowMouseMove = useCallback((e: MouseEvent) => {
        if (isDraggingCenterline) {
            const canvas = canvasRef.current;
            if (!canvas) return;
            const rect = canvas.getBoundingClientRect();
            const newX = Math.max(0, Math.min(e.clientX - rect.left, canvas.width));
            setCenterlineX(newX);
        }
    }, [isDraggingCenterline]);

    const handleWindowMouseUp = useCallback(() => {
        if (isDraggingCenterline) {
            setIsDraggingCenterline(false);
        }
    }, [isDraggingCenterline]);

    const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
        e.preventDefault();
        const touch = e.touches[0];
        if (!touch) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const x = touch.clientX - rect.left;
        if (isSplitView && Math.abs(x - centerlineX) < 20) {
            setIsDraggingCenterline(true);
        }
    };

    const handleTouchMove = useCallback((e: TouchEvent) => {
        if (!isDraggingCenterline) return;
        e.preventDefault();
        const touch = e.touches[0];
        if (!touch) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const newX = Math.max(20, Math.min(touch.clientX - rect.left, canvas.width - 20));
        setCenterlineX(newX);
    }, [isDraggingCenterline]);

    const handleTouchEnd = useCallback(() => {
        setIsDraggingCenterline(false);
    }, []);

    useEffect(() => {
        window.addEventListener('mousemove', handleWindowMouseMove);
        window.addEventListener('mouseup', handleWindowMouseUp);
        window.addEventListener('touchmove', handleTouchMove, { passive: false });
        window.addEventListener('touchend', handleTouchEnd);
        window.addEventListener('touchcancel', handleTouchEnd);

        return () => {
            window.removeEventListener('mousemove', handleWindowMouseMove);
            window.removeEventListener('mouseup', handleWindowMouseUp);
            window.removeEventListener('touchmove', handleTouchMove);
            window.removeEventListener('touchend', handleTouchEnd);
            window.removeEventListener('touchcancel', handleTouchEnd);
        };
    }, [handleWindowMouseMove, handleWindowMouseUp, handleTouchMove, handleTouchEnd]);

    const { initialFemoral, initialTibial } = getBoundaryAdjustedValues();

    return (
        <div className="relative flex flex-col h-full overflow-y-auto lg:overflow-hidden bg-gradient-to-br from-[#1E1E1E] to-[#121212]">
            <div className="fixed top-[-30%] left-1/2 transform -translate-x-1/2 w-[80vw] h-[80vw] bg-cyan-900/5 rounded-full blur-[150px] pointer-events-none" />
            <div className="fixed top-[-10%] left-1/2 transform -translate-x-1/2 w-[40vw] h-[40vw] bg-white/3 rounded-full blur-[100px] pointer-events-none" />

            <div className="flex justify-between items-center no-print px-2 py-1 relative z-10">
                <h2 className="text-3xl font-bold text-[#E0E0E0] uppercase">PRE – OP Resection Simulation</h2>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-4 lg:grid-cols-4 gap-3 flex-grow min-h-0 px-2 mb-2 relative z-10 overflow-visible lg:overflow-hidden pb-4">
                {/* Column 1: Pre-Op Alignment View - 25% */}
                <div className="md:col-span-1 lg:col-span-1 hidden md:flex flex-col min-h-0 max-h-full overflow-hidden">
                    <ShortLegHKAView />
                </div>

                {/* Column 2: Controls & Graph - 25% */}
                <div className="md:col-span-1 lg:col-span-1 relative bg-[#1a1a1a] border border-[#333333] p-2 rounded-lg flex flex-col gap-1 min-h-0 h-full overflow-hidden">
                    <div className="absolute inset-0 bg-noise opacity-[0.02] pointer-events-none rounded-lg" />

                    <div className="bg-black/40 px-2 py-1 rounded-md text-center border border-[#333333] relative z-10 shrink-0">
                        <p className="text-[11px] text-gray-400">Pre-Op mHKA</p>
                        <p className="font-bold text-lg text-gray-100">{valgusResults.mhka?.toFixed(1) ?? '--'}°</p>
                    </div>

                    <div className="relative z-10 shrink-0">
                        <label className="block text-[11px] font-semibold mb-0.5 text-gray-400">Femoral Valgus Cut</label>
                        <div className="flex items-center space-x-1.5">
                            <button onClick={() => setFemoralCutSim((femoralCutSim ?? initialFemoral) - 0.5)} className="bg-[#2A2B2C] hover:bg-[#38393B] border border-[#444448] text-white font-black w-12 h-11 text-2xl rounded-md transition active:scale-95 cursor-pointer flex items-center justify-center shrink-0">−</button>
                            <input type="number" step="0.5" value={femoralCutSim ?? ''} onChange={e => { const v = parseFloat(e.target.value); if (!isNaN(v)) setFemoralCutSim(v); }} className="w-full h-11 p-1 rounded-md text-center text-xl font-bold bg-[#1e1e1e] border border-[#333333] text-gray-100 focus:outline-none focus:border-[#6D282C]" />
                            <button onClick={() => setFemoralCutSim((femoralCutSim ?? initialFemoral) + 0.5)} className="bg-[#2A2B2C] hover:bg-[#38393B] border border-[#444448] text-white font-black w-12 h-11 text-2xl rounded-md transition active:scale-95 cursor-pointer flex items-center justify-center shrink-0">+</button>
                        </div>
                    </div>

                    <div className="relative z-10 shrink-0">
                        <label className="block text-[11px] font-semibold mb-0.5 text-gray-400">Tibial Varus Cut</label>
                        <div className="flex items-center space-x-1.5">
                            <button onClick={() => setTibialCutSim((tibialCutSim ?? initialTibial) - 0.5)} className="bg-[#2A2B2C] hover:bg-[#38393B] border border-[#444448] text-white font-black w-12 h-11 text-2xl rounded-md transition active:scale-95 cursor-pointer flex items-center justify-center shrink-0">−</button>
                            <input type="number" step="0.5" value={tibialCutSim ?? ''} onChange={e => { const v = parseFloat(e.target.value); if (!isNaN(v)) setTibialCutSim(v); }} className="w-full h-11 p-1 rounded-md text-center text-xl font-bold bg-[#1e1e1e] border border-[#333333] text-gray-100 focus:outline-none focus:border-[#6D282C]" />
                            <button onClick={() => setTibialCutSim((tibialCutSim ?? initialTibial) + 0.5)} className="bg-[#2A2B2C] hover:bg-[#38393B] border border-[#444448] text-white font-black w-12 h-11 text-2xl rounded-md transition active:scale-95 cursor-pointer flex items-center justify-center shrink-0">+</button>
                        </div>
                    </div>

                    <div className="bg-[#6D282C]/20 border-2 border-[#6D282C] px-2 py-1 rounded-md text-center relative z-10 shrink-0">
                        <p className="text-xs text-[#ff8fa3]">Post-Simulation mHKA</p>
                        <p className="font-bold text-xl text-[#ff8fa3]">{postOpMHKAStr}</p>
                    </div>

                    {/* Dynamic CPAK Graph */}
                    <div className="relative z-10 flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden">
                        <CpakSimulationGraph
                            mpta={valgusResults.mpta}
                            ldfa={valgusResults.ldfa}
                            ama={VCA_DEGREES}
                            femoralCut={femoralCutSim ?? appliedFemoralCutSim ?? 0}
                            tibialCut={tibialCutSim ?? appliedTibialCutSim ?? 0}
                            className="w-full h-full"
                        />
                    </div>

                    {/* Reset Button */}
                    <div className="relative z-10 shrink-0">
                        <button
                            onClick={resetSimulation}
                            className="w-full h-9 py-2 px-4 bg-[#333333] hover:bg-[#444444] border border-[#44444c] text-gray-200 hover:text-white font-bold text-xs uppercase tracking-wider rounded-lg transition active:scale-98 shadow-sm flex items-center justify-center gap-1.5"
                        >
                            Reset Simulation
                        </button>
                    </div>
                </div>

                {/* Simulation View - 50% */}
                <div className="md:col-span-2 lg:col-span-2 relative bg-[#1a1a1a] border border-[#333333] p-1 rounded-lg flex items-center justify-center bg-black min-h-[28.125rem] md:min-h-0 lg:min-h-0 md:max-h-full lg:max-h-full overflow-visible lg:overflow-hidden">
                    <div className="absolute inset-0 bg-noise opacity-[0.02] pointer-events-none rounded-lg" />
                    {!isLoaded && !valgusImageSrc && <p className="text-gray-500 p-4 text-center relative z-10">Load a Short Leg X-ray in the planner to begin simulation.</p>}
                    {!isLoaded && valgusImageSrc && !isDisplayableImage(valgusImageSrc) && (
                        <div className="text-center p-8 border-2 border-dashed border-yellow-700/50 rounded-lg bg-yellow-900/10 relative z-10">
                            <p className="text-xl font-bold text-yellow-500">X-ray unavailable offline</p>
                            <p className="text-sm mt-2 text-yellow-600/70">Reconnect to the internet to run surgical simulation</p>
                        </div>
                    )}
                    {!isLoaded && isDisplayableImage(valgusImageSrc) && <p className="text-gray-400 relative z-10">Loading Simulation...</p>}
                    <canvas
                        ref={canvasRef}
                        className={`transition-opacity duration-300 relative z-10 ${!isLoaded ? 'opacity-0' : 'opacity-100'}`}
                        onMouseDown={handleCanvasMouseDown}
                        onMouseMove={handleCanvasMouseMove}
                        onMouseLeave={() => canvasRef.current ? canvasRef.current.style.cursor = 'default' : null}
                        onTouchStart={handleTouchStart}
                        onTouchMove={(e) => e.preventDefault()}
                        style={{ touchAction: 'none' }}
                    />
                </div>
            </div>

            <div className="mt-1 flex justify-between px-2 pb-2 relative z-10">
                {/* Back Button */}
                <button
                    onClick={() => {
                        if (canvasRef.current) {
                            setShortLegSimAfterImage(canvasRef.current.toDataURL('image/png'));
                        }
                        setPage('short-leg-results-analysis');
                    }}
                    className="group relative py-2 px-4 bg-[#252525] border border-[#444444] rounded-sm 
                               shadow-[0_4px_15px_rgba(0,0,0,0.3)] 
                               transition-all duration-300 ease-out
                               hover:bg-[#333333] hover:border-[#555555] hover:shadow-[0_0_20px_rgba(109,40,44,0.2)]
                               active:scale-[0.98] flex items-center"
                >
                    <div className="absolute inset-0 bg-noise opacity-[0.05] pointer-events-none" />
                    <span className="relative flex items-center gap-2 text-sm font-bold text-gray-200 tracking-wider group-hover:text-white">
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                            <path fillRule="evenodd" d="M9.707 16.707a1 1 0 01-1.414 0l-6-6a1 1 0 010-1.414l6-6a1 1 0 011.414 1.414L5.414 9H17a1 1 0 110 2H5.414l4.293 4.293a1 1 0 010 1.414z" clipRule="evenodd" />
                        </svg>
                        BACK
                    </span>
                    <div className="absolute top-0 left-0 w-1.5 h-1.5 border-t border-l border-gray-600 transition-colors group-hover:border-[#6D282C]/50" />
                    <div className="absolute bottom-0 right-0 w-1.5 h-1.5 border-b border-r border-gray-600 transition-colors group-hover:border-[#6D282C]/50" />
                </button>

                {/* Instructions Button */}
                <button
                    onClick={() => {
                        if (canvasRef.current) {
                            setShortLegSimAfterImage(canvasRef.current.toDataURL('image/png'));
                        }
                        setPreviousPage('short-leg-simulation');
                        setPage('intra-op-instructions');
                    }}
                    className="group relative py-2 px-6 bg-[#6D282C] border border-[#893338] rounded-sm 
                               shadow-[0_4px_20px_rgba(109,40,44,0.4)] 
                               transition-all duration-300 ease-out
                               hover:bg-[#893338] hover:border-[#a04046] hover:shadow-[0_0_30px_rgba(109,40,44,0.6)]
                               active:scale-[0.98] flex items-center"
                >
                    <div className="absolute inset-0 bg-noise opacity-[0.1] pointer-events-none" />
                    <span className="relative flex items-center gap-2 text-sm font-bold text-white tracking-widest">
                        INSTRUCTIONS
                        <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
                            <path fillRule="evenodd" d="M10.293 3.293a1 1 0 011.414 0l6 6a1 1 0 010 1.414l-6 6a1 1 0 01-1.414-1.414L14.586 11H3a1 1 0 110-2h11.586l-4.293-4.293a1 1 0 010-1.414z" clipRule="evenodd" />
                        </svg>
                    </span>
                    <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-[#ff8fa3]/30 transition-colors group-hover:border-white/50" />
                    <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-[#ff8fa3]/30 transition-colors group-hover:border-white/50" />
                </button>
            </div>
        </div>
    );
};

export default ShortLegSimulationPage;

