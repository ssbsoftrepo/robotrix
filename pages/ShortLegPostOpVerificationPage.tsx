import React, { useState, useRef, useEffect, useCallback } from 'react';
import ReactDOM from 'react-dom';
import { useAppContext } from '../context/AppContext';
import { Point, LegSide, ValgusResults, getFemurType } from '../types';
import { isDisplayableImage } from '../utils/storage';

const VCA_DEGREES = 5; // VCA is always 5 degrees for short leg
const BASE_HANDLE_RADIUS = 6;
const BASE_LINE_WIDTH = 4;

const LANDMARK_COLORS = {
    femurAnatomicAxis: '#34C759',    // Bright Green
    tibiaMechanicalAxis: '#FF3B30',  // Bright Red
    femoralJointLine: '#007AFF',     // Bright Blue
    tibialJointLine: '#FFD60A',      // Bright Yellow
};

const landmarkToSetMap: Record<string, string> = {
    femurAnatomicAxisPoint: 'femurAnatomicAxis',
    tibiaMechanicalAxisPoint: 'tibiaMechanicalAxis',
    femoralMedial: 'femoralJointLine',
    femoralLateral: 'femoralJointLine',
    tibialMedial: 'tibialJointLine',
    tibialLateral: 'tibialJointLine',
};

// --- Helper Functions ---
const angleBetweenVectors = (v1: Point, v2: Point) => {
    const dot = v1.x * v2.x + v1.y * v2.y;
    const mag1 = Math.sqrt(v1.x ** 2 + v1.y ** 2);
    const mag2 = Math.sqrt(v2.x ** 2 + v2.y ** 2);
    if (mag1 === 0 || mag2 === 0) return 0;
    const cosTheta = Math.max(-1, Math.min(1, dot / (mag1 * mag2)));
    return Math.acos(cosTheta) * (180 / Math.PI);
};

const getShortLegCpakType = (ahka: number, jlo: number): string => {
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

const resolveMedialLateral = (
    p1: Point,
    p2: Point,
    _kneeCenter: Point,
    legSide: LegSide
) => {
    const leftPoint = p1.x <= p2.x ? p1 : p2;
    const rightPoint = p1.x <= p2.x ? p2 : p1;
    const isRightLeg = legSide === 'right';
    return {
        medial: isRightLeg ? rightPoint : leftPoint,
        lateral: isRightLeg ? leftPoint : rightPoint,
    };
};

const calculateLineAngle = (p1: Point, p2: Point, p3: Point, p4: Point, isLdfa: boolean) => {
    // p1->p2 is the axis (pointing towards joint)
    // p3 is Medial, p4 is Lateral on the joint line
    const axisVec = { x: p2.x - p1.x, y: p2.y - p1.y };
    const jointVec = { x: p4.x - p3.x, y: p4.y - p3.y }; // Medial to Lateral

    const axisAway = { x: -axisVec.x, y: -axisVec.y };
    const sideVec = isLdfa ? jointVec : { x: -jointVec.x, y: -jointVec.y };

    const dot = axisAway.x * sideVec.x + axisAway.y * sideVec.y;
    const mag1 = Math.sqrt(axisAway.x * axisAway.x + axisAway.y * axisAway.y);
    const mag2 = Math.sqrt(sideVec.x * sideVec.x + sideVec.y * sideVec.y);

    if (mag1 === 0 || mag2 === 0) return 0;
    return Math.acos(Math.max(-1, Math.min(1, dot / (mag1 * mag2)))) * (180 / Math.PI);
};

/**
 * Compute the mechanical axis point from anatomic axis (5° offset).
 * Left leg: dotted line is to the LEFT of green line (-offsetRad).
 * Right leg: dotted line is to the RIGHT of green line (+offsetRad).
 */
const computeMechanicalAxisPoint = (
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

// --- CAMERA MODAL ---
const CameraModal: React.FC<{
    isOpen: boolean; onClose: () => void; onCapture: (dataUrl: string) => void;
}> = ({ isOpen, onClose, onCapture }) => {
    const videoRef = useRef<HTMLVideoElement>(null);
    const overlayRef = useRef<HTMLCanvasElement>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const [capturedImage, setCapturedImage] = useState<string | null>(null);
    const [cropRect, setCropRect] = useState({ x: 10, y: 10, width: 80, height: 80 });
    const cropBoxRef = useRef<HTMLDivElement>(null);
    const [activeInteraction, setActiveInteraction] = useState<string | null>(null);
    const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
    const [mounted, setMounted] = useState(false);

    useEffect(() => {
        setMounted(true);
        return () => setMounted(false);
    }, []);

    const stopCamera = useCallback(() => {
        if (streamRef.current) {
            streamRef.current.getTracks().forEach(track => track.stop());
            streamRef.current = null;
        }
        if (videoRef.current) {
            videoRef.current.srcObject = null;
            videoRef.current.load();
        }
    }, []);

    useEffect(() => {
        return () => {
            if (capturedImage && capturedImage.startsWith('blob:')) URL.revokeObjectURL(capturedImage);
            stopCamera();
        };
    }, [capturedImage, stopCamera]);

    const handleClose = useCallback(() => {
        if (capturedImage && capturedImage.startsWith('blob:')) URL.revokeObjectURL(capturedImage);
        setCapturedImage(null);
        stopCamera();
        onClose();
    }, [capturedImage, onClose, stopCamera]);

    useEffect(() => {
        if (isOpen && !capturedImage) {
            navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
                .then(stream => {
                    streamRef.current = stream;
                    if (videoRef.current) {
                        videoRef.current.srcObject = stream;
                        videoRef.current.play().catch(e => console.error("Auto-play failed:", e));
                        videoRef.current.onloadedmetadata = () => {
                            if (overlayRef.current && videoRef.current) {
                                overlayRef.current.width = videoRef.current.videoWidth;
                                overlayRef.current.height = videoRef.current.videoHeight;
                                const ctx = overlayRef.current.getContext('2d');
                                if (ctx) {
                                    ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
                                    ctx.lineWidth = 1;
                                    ctx.beginPath();
                                    ctx.moveTo(ctx.canvas.width / 2, 0); ctx.lineTo(ctx.canvas.width / 2, ctx.canvas.height);
                                    ctx.moveTo(0, ctx.canvas.height / 2); ctx.lineTo(ctx.canvas.width, ctx.canvas.height / 2);
                                    ctx.stroke();
                                }
                            }
                        };
                    }
                })
                .catch(err => { console.error("Error accessing camera: ", err); onClose(); });
        }
    }, [isOpen, capturedImage, onClose]);

    const handleCapture = async () => {
        const video = videoRef.current;
        if (video && video.videoWidth > 0 && video.videoHeight > 0) {
            try {
                if (video.paused) await video.play();
                let attempts = 0;
                while ((video.readyState < 2 || video.currentTime === 0) && attempts < 10) { await new Promise(resolve => setTimeout(resolve, 50)); attempts++; }
                await new Promise(resolve => setTimeout(resolve, 200));
                const canvas = document.createElement('canvas');
                const MAX_DIM = 1024;
                let w = video.videoWidth; let h = video.videoHeight;
                if (w > MAX_DIM || h > MAX_DIM) { const scale = MAX_DIM / Math.max(w, h); w *= scale; h *= scale; }
                canvas.width = w; canvas.height = h;
                const ctx = canvas.getContext('2d');
                if (ctx) {
                    ctx.drawImage(video, 0, 0, w, h);
                    canvas.toBlob((blob) => {
                        if (blob) {
                            if (capturedImage && capturedImage.startsWith('blob:')) URL.revokeObjectURL(capturedImage);
                            setCapturedImage(URL.createObjectURL(blob));
                            stopCamera();
                        }
                    }, 'image/jpeg', 0.85);
                }
            } catch (err) { console.error("Capture failed:", err); }
        }
    };

    const handleCropSave = () => {
        if (capturedImage) {
            const img = new Image();
            img.onload = () => {
                const canvas = document.createElement('canvas');
                const fullW = img.naturalWidth; const fullH = img.naturalHeight;
                const scaleX = fullW / 100; const scaleY = fullH / 100;
                const cropW = cropRect.width * scaleX; const cropH = cropRect.height * scaleY;
                canvas.width = cropW; canvas.height = cropH;
                const ctx = canvas.getContext('2d');
                if (ctx) {
                    ctx.drawImage(img, cropRect.x * scaleX, cropRect.y * scaleY, cropW, cropH, 0, 0, cropW, cropH);
                    canvas.toBlob((blob) => {
                        if (blob) {
                            const reader = new FileReader();
                            reader.onloadend = () => { onCapture(reader.result as string); handleClose(); };
                            reader.readAsDataURL(blob);
                        }
                    }, 'image/jpeg', 0.9);
                }
            };
            img.src = capturedImage;
        }
    };

    const handleCropMouseDown = (e: React.MouseEvent | React.TouchEvent, interaction: string) => {
        e.stopPropagation(); setActiveInteraction(interaction);
        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
        setDragStart({ x: clientX, y: clientY });
    };

    const handleCropMouseMove = (e: React.MouseEvent | React.TouchEvent) => {
        if (!activeInteraction) return;
        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
        const container = cropBoxRef.current?.parentElement;
        if (!container) return;
        const dx = ((clientX - dragStart.x) / container.clientWidth) * 100;
        const dy = ((clientY - dragStart.y) / container.clientHeight) * 100;
        setCropRect(prev => {
            const next = { ...prev };
            if (activeInteraction === 'move') {
                next.x = Math.max(0, Math.min(100 - prev.width, prev.x + dx));
                next.y = Math.max(0, Math.min(100 - prev.height, prev.y + dy));
            } else {
                if (activeInteraction.includes('l')) { next.x = Math.min(prev.x + prev.width - 10, Math.max(0, prev.x + dx)); next.width = prev.width + (prev.x - next.x); }
                if (activeInteraction.includes('r')) next.width = Math.max(10, Math.min(100 - prev.x, prev.width + dx));
                if (activeInteraction.includes('t')) { next.y = Math.min(prev.y + prev.height - 10, Math.max(0, prev.y + dy)); next.height = prev.height + (prev.y - next.y); }
                if (activeInteraction.includes('b')) next.height = Math.max(10, Math.min(100 - prev.y, prev.height + dy));
            }
            return next;
        });
        setDragStart({ x: clientX, y: clientY });
    };

    const handleTouch = (action: () => void) => (e: React.TouchEvent) => {
        e.preventDefault();
        action();
    };

    if (!isOpen || !mounted) return null;
    return ReactDOM.createPortal(
        <div className="fixed inset-0 bg-black bg-opacity-75 z-[9999] flex items-center justify-center p-4">
            <div className="bg-[#1e1f20] border border-[#6D282C] p-4 rounded-lg relative w-full max-w-3xl text-center shadow-2xl">
                {!capturedImage ? (
                    <>
                        <h3 className="text-xl font-semibold mb-4 uppercase">Live Capture with Alignment Grid</h3>
                        <div className="relative inline-block border-2 border-[#6D282C]">
                            <video ref={videoRef} autoPlay playsInline muted className="w-full h-auto rounded"></video>
                            <canvas ref={overlayRef} className="absolute top-0 left-0 w-full h-full"></canvas>
                        </div>
                        <div className="mt-4 flex justify-center space-x-4">
                            <button onClick={handleCapture} onTouchEnd={handleTouch(handleCapture)} className="relative px-8 py-3 bg-[#6D282C] border border-[#893338] rounded-sm shadow-[0_4px_20px_rgba(109,40,44,0.4)] transition-all duration-300 ease-out hover:bg-[#893338] hover:border-[#a04046] hover:shadow-[0_0_30px_rgba(109,40,44,0.6)] active:scale-[0.98] text-white font-bold tracking-wide">Capture</button>
                            <button onClick={handleClose} onTouchEnd={handleTouch(handleClose)} className="relative px-8 py-3 bg-[#2a2b2c] border border-[#5f6368] rounded-sm shadow-[0_2px_10px_rgba(0,0,0,0.3)] transition-all duration-300 ease-out hover:bg-[#3a3b3c] hover:border-[#777] active:scale-[0.98] text-white font-bold tracking-wide">Cancel</button>
                        </div>
                    </>
                ) : (
                    <>
                        <h3 className="text-xl font-semibold mb-4 uppercase">Crop Captured Image</h3>
                        <div className="relative inline-block border-2 border-[#893338] overflow-hidden select-none touch-none" onMouseMove={handleCropMouseMove} onTouchMove={handleCropMouseMove} onMouseUp={() => setActiveInteraction(null)} onTouchEnd={() => setActiveInteraction(null)}>
                            <img src={capturedImage} alt="Captured" className="w-full h-auto pointer-events-none" />
                            <div ref={cropBoxRef} onMouseDown={(e) => handleCropMouseDown(e, 'move')} onTouchStart={(e) => handleCropMouseDown(e, 'move')} className="absolute border-2 border-dashed border-white bg-white/20 cursor-move" style={{ left: `${cropRect.x}%`, top: `${cropRect.y}%`, width: `${cropRect.width}%`, height: `${cropRect.height}%` }}>
                                <div className="absolute -top-3 -left-3 w-6 h-6 bg-[#893338] border-2 border-white rounded-full cursor-nw-resize z-50 shadow-md" onMouseDown={(e) => handleCropMouseDown(e, 'tl')} onTouchStart={(e) => handleCropMouseDown(e, 'tl')} />
                                <div className="absolute -top-3 -right-3 w-6 h-6 bg-[#893338] border-2 border-white rounded-full cursor-ne-resize z-50 shadow-md" onMouseDown={(e) => handleCropMouseDown(e, 'tr')} onTouchStart={(e) => handleCropMouseDown(e, 'tr')} />
                                <div className="absolute -bottom-3 -left-3 w-6 h-6 bg-[#893338] border-2 border-white rounded-full cursor-sw-resize z-50 shadow-md" onMouseDown={(e) => handleCropMouseDown(e, 'bl')} onTouchStart={(e) => handleCropMouseDown(e, 'bl')} />
                                <div className="absolute -bottom-3 -right-3 w-6 h-6 bg-[#893338] border-2 border-white rounded-full cursor-se-resize z-50 shadow-md" onMouseDown={(e) => handleCropMouseDown(e, 'br')} onTouchStart={(e) => handleCropMouseDown(e, 'br')} />
                            </div>
                        </div>
                        <div className="mt-4 flex justify-center space-x-4">
                            <button onClick={handleCropSave} onTouchEnd={handleTouch(handleCropSave)} className="relative px-8 py-3 bg-[#6D282C] border border-[#893338] rounded-sm shadow-[0_4px_20px_rgba(109,40,44,0.4)] transition-all duration-300 ease-out hover:bg-[#893338] hover:border-[#a04046] hover:shadow-[0_0_30px_rgba(109,40,44,0.6)] active:scale-[0.98] text-white font-bold tracking-wide">Finalize Crop</button>
                            <button onClick={() => { if (capturedImage?.startsWith('blob:')) URL.revokeObjectURL(capturedImage); setCapturedImage(null); }} onTouchEnd={handleTouch(() => { if (capturedImage?.startsWith('blob:')) URL.revokeObjectURL(capturedImage); setCapturedImage(null); })} className="relative px-8 py-3 bg-[#2a2b2c] border border-[#5f6368] rounded-sm shadow-[0_2px_10px_rgba(0,0,0,0.3)] transition-all duration-300 ease-out hover:bg-[#3a3b3c] hover:border-[#777] active:scale-[0.98] text-white font-bold tracking-wide">Retake</button>
                            <button onClick={handleClose} onTouchEnd={handleTouch(handleClose)} className="relative px-8 py-3 bg-[#2a2b2c] border border-[#5f6368] rounded-sm shadow-[0_2px_10px_rgba(0,0,0,0.3)] transition-all duration-300 ease-out hover:bg-[#3a3b3c] hover:border-[#777] active:scale-[0.98] text-white font-bold tracking-wide">Cancel</button>
                        </div>
                    </>
                )}
            </div>
        </div>,
        document.body
    );
};

const ResultItem: React.FC<{ label: string; value: string | number | null; large?: boolean }> = ({ label, value, large = false }) => {
    const displayValue = String(value ?? '--');

    return (
        <div className={`bg-[#252525] rounded-lg border border-[#6D282C]/50 ${large ? 'p-1.5' : 'p-1'}`}>
            <p className="text-[0.5625rem] text-[#ff8fa3] font-bold uppercase whitespace-nowrap overflow-hidden text-ellipsis">{label}</p>
            <p className={`font-bold text-[#ff8fa3] ${large ? 'text-xl' : 'text-xs'} truncate`} title={displayValue}>
                {displayValue}
            </p>
        </div>
    );
};

const ShortLegPostOpPlanner: React.FC = () => {
    const {
        legSide,
        postOpShortLegImage,
        setPostOpShortLegImage,
        postOpShortLegLandmarks: landmarks,
        setPostOpShortLegLandmarks: setLandmarks,
        postOpShortLegResults: results,
        setPostOpShortLegResults: setResults,
    } = useAppContext();

    const [fileName, setFileName] = useState('No file chosen');

    const [visibleLandmarkSets, setVisibleLandmarkSets] = useState<Set<string>>(() => {
        const initial = new Set<string>();
        if (landmarks.femurAnatomicAxisPoint) initial.add('femurAnatomicAxis');
        if (landmarks.tibiaMechanicalAxisPoint) initial.add('tibiaMechanicalAxis');
        if (landmarks.femoralMedial || landmarks.femoralLateral) initial.add('femoralJointLine');
        if (landmarks.tibialMedial || landmarks.tibialLateral) initial.add('tibialJointLine');
        return initial;
    });
    const [pipPosition, setPipPosition] = useState({ x: 20, y: 20 });
    const [isCameraOpen, setIsCameraOpen] = useState(false);

    const imageRef = useRef<HTMLImageElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const pipCanvasRef = useRef<HTMLCanvasElement>(null);
    const pipViewerRef = useRef<HTMLDivElement>(null);

    const draggingPointRef = useRef<string | null>(null);
    const isDraggingPipRef = useRef(false);
    const pipDragOffset = useRef({ x: 0, y: 0 });
    const localResultsRef = useRef(results);
    const prevLegSideRef = useRef(legSide);
    const viewerRef = useRef<HTMLDivElement>(null);

    // Zoom and Pan State
    const [zoom, setZoom] = useState(1);
    const [panOffset, setPanOffset] = useState({ x: 0, y: 0 });
    const zoomRef = useRef(1);
    const panOffsetRef = useRef({ x: 0, y: 0 });
    useEffect(() => { zoomRef.current = zoom; }, [zoom]);
    useEffect(() => { panOffsetRef.current = panOffset; }, [panOffset]);
    const isPanningRef = useRef(false);
    const panStartRef = useRef({ x: 0, y: 0 });
    const MIN_ZOOM = 1;
    const MAX_ZOOM = 4;

    // Pinch-to-Zoom Refs
    const initialPinchDistanceRef = useRef<number | null>(null);
    const initialInitialPinchZoomRef = useRef<number>(1);
    const initialPanOffsetRef = useRef({ x: 0, y: 0 });
    const lastResizeTimeRef = useRef(0);

    const zoomIn = () => setZoom(z => Math.min(z + 0.2, MAX_ZOOM));
    const zoomOut = () => setZoom(z => Math.max(z - 0.2, MIN_ZOOM));
    const resetZoom = () => { setZoom(1); setPanOffset({ x: 0, y: 0 }); };

    useEffect(() => { localResultsRef.current = results; }, [results]);

    useEffect(() => {
        if (prevLegSideRef.current !== legSide) {
            setLandmarks(prev => {
                if (!prev.femoralMedial || !prev.femoralLateral || !prev.tibialMedial || !prev.tibialLateral) return prev;
                return {
                    ...prev,
                    femoralMedial: prev.femoralLateral,
                    femoralLateral: prev.femoralMedial,
                    tibialMedial: prev.tibialLateral,
                    tibialLateral: prev.tibialMedial,
                };
            });
            prevLegSideRef.current = legSide;
        }
    }, [legSide, setLandmarks]);

    const resetLandmarks = useCallback((canvas: HTMLCanvasElement) => {
        const w = imageRef.current?.naturalWidth || canvas.width;
        const h = imageRef.current?.naturalHeight || canvas.height;
        const isLeft = legSide === 'left';

        setLandmarks({
            kneeCenter: { x: w * 0.5, y: h * 0.5 },
            femurAnatomicAxisPoint: { x: w * 0.5, y: h * 0.2 },
            tibiaMechanicalAxisPoint: { x: w * 0.5, y: h * 0.8 },
            femoralMedial: { x: isLeft ? w * 0.45 : w * 0.55, y: h * 0.55 },
            femoralLateral: { x: isLeft ? w * 0.55 : w * 0.45, y: h * 0.55 },
            tibialMedial: { x: isLeft ? w * 0.45 : w * 0.55, y: h * 0.6 },
            tibialLateral: { x: isLeft ? w * 0.55 : w * 0.45, y: h * 0.6 },
        });
    }, [legSide, setLandmarks]);

    const updateCalculations = useCallback(() => {
        const { kneeCenter, femurAnatomicAxisPoint, tibiaMechanicalAxisPoint, femoralMedial, femoralLateral, tibialMedial, tibialLateral } = landmarks;
        if (!kneeCenter) return;

        let newResults: Partial<ValgusResults> = { ...localResultsRef.current };

        // LDFA: angle between femoral articulating line (blue) and femur anatomic axis (green) on lateral side + 5° (VCA)
        if (
            visibleLandmarkSets.has('femurAnatomicAxis') &&
            visibleLandmarkSets.has('femoralJointLine') &&
            femurAnatomicAxisPoint &&
            femoralMedial && femoralLateral
        ) {
            const { medial: trueMedial, lateral: trueLateral } = resolveMedialLateral(femoralMedial, femoralLateral, kneeCenter, legSide);
            const rawLdfa = calculateLineAngle(femurAnatomicAxisPoint, kneeCenter, trueMedial, trueLateral, true);
            newResults.ldfa = rawLdfa + VCA_DEGREES;
        } else {
            newResults.ldfa = null;
        }

        // MPTA: angle between tibial articulating line (yellow) and tibia mechanical axis (red) on medial side
        if (
            visibleLandmarkSets.has('tibiaMechanicalAxis') &&
            visibleLandmarkSets.has('tibialJointLine') &&
            tibiaMechanicalAxisPoint &&
            tibialMedial && tibialLateral
        ) {
            const { medial: trueMedial, lateral: trueLateral } = resolveMedialLateral(tibialMedial, tibialLateral, kneeCenter, legSide);
            newResults.mpta = calculateLineAngle(tibiaMechanicalAxisPoint, kneeCenter, trueMedial, trueLateral, false);
        } else {
            newResults.mpta = null;
        }

        // mHKA: mechanical axis (5° offset from anatomic) and tibia mechanical axis (red)
        if (
            visibleLandmarkSets.has('femurAnatomicAxis') &&
            visibleLandmarkSets.has('tibiaMechanicalAxis') &&
            femurAnatomicAxisPoint &&
            tibiaMechanicalAxisPoint
        ) {
            const mechAxisPoint = computeMechanicalAxisPoint(kneeCenter, femurAnatomicAxisPoint, legSide);
            const femurMechVec = { x: mechAxisPoint.x - kneeCenter.x, y: mechAxisPoint.y - kneeCenter.y };
            const tibiaVec = { x: tibiaMechanicalAxisPoint.x - kneeCenter.x, y: tibiaMechanicalAxisPoint.y - kneeCenter.y };
            const rawAngle = angleBetweenVectors(femurMechVec, tibiaVec);
            newResults.mhka = 180 - rawAngle;
        } else {
            newResults.mhka = null;
        }

        if (newResults.ldfa != null && newResults.mpta != null) {
            const ahka = newResults.mpta - newResults.ldfa;
            const jlo = Number((newResults.mpta + newResults.ldfa).toFixed(1));
            newResults = {
                ...newResults,
                ahka,
                jlo,
                femurType: getFemurType(newResults.ldfa),
                cpak: getShortLegCpakType(ahka, jlo),
            };
        } else {
            newResults = {
                ...newResults,
                ahka: null,
                jlo: null,
                femurType: '--',
                cpak: '--',
            };
        }

        if (JSON.stringify(newResults) !== JSON.stringify(localResultsRef.current)) {
            localResultsRef.current = newResults;
            setResults(newResults);
        }
    }, [landmarks, visibleLandmarkSets, legSide, setResults]);

    useEffect(() => {
        updateCalculations();
    }, [landmarks, visibleLandmarkSets, legSide, updateCalculations]);

    const draw = useCallback(() => {
        const canvas = canvasRef.current;
        const image = imageRef.current;
        if (!canvas || !image) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.clearRect(0, 0, canvas.width, canvas.height);

        if (Object.keys(landmarks).length === 0) return;

        ctx.save();

        const dpr = window.devicePixelRatio || 1;
        ctx.translate(canvas.width / (2 * dpr), canvas.height / (2 * dpr));
        ctx.translate(panOffset.x, panOffset.y);
        ctx.scale(zoom, zoom);

        const imgW = parseFloat(image.style.width) || 0;
        const imgH = parseFloat(image.style.height) || 0;
        ctx.translate(-imgW / 2, -imgH / 2);

        const scaleX = image.naturalWidth ? imgW / image.naturalWidth : 1;
        const scaleY = image.naturalHeight ? imgH / image.naturalHeight : 1;
        ctx.scale(scaleX, scaleY);

        const scaledRadius = BASE_HANDLE_RADIUS / (zoom * scaleX);
        const scaledLineWidth = BASE_LINE_WIDTH / (zoom * scaleX);
        const scaledFontSize = 16 / (zoom * scaleX);

        ctx.font = `bold ${scaledFontSize}px Roboto, sans-serif`;

        const { kneeCenter, femurAnatomicAxisPoint, tibiaMechanicalAxisPoint, femoralMedial, femoralLateral, tibialMedial, tibialLateral } = landmarks;

        // 1. Femur Anatomic Axis (Green) + 5° dotted white mechanical axis line
        if (visibleLandmarkSets.has('femurAnatomicAxis') && femurAnatomicAxisPoint && kneeCenter) {
            ctx.strokeStyle = LANDMARK_COLORS.femurAnatomicAxis;
            ctx.lineWidth = scaledLineWidth;
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(femurAnatomicAxisPoint.x, femurAnatomicAxisPoint.y);
            ctx.lineTo(kneeCenter.x, kneeCenter.y);
            ctx.stroke();

            ctx.fillStyle = LANDMARK_COLORS.femurAnatomicAxis;
            ctx.beginPath(); ctx.arc(femurAnatomicAxisPoint.x, femurAnatomicAxisPoint.y, scaledRadius, 0, Math.PI * 2); ctx.fill();
            ctx.beginPath(); ctx.arc(kneeCenter.x, kneeCenter.y, scaledRadius, 0, Math.PI * 2); ctx.fill();

            const mechPoint = computeMechanicalAxisPoint(kneeCenter, femurAnatomicAxisPoint, legSide);
            ctx.strokeStyle = '#FFFFFF';
            ctx.lineWidth = scaledLineWidth * 0.8;
            ctx.setLineDash([scaledLineWidth * 3, scaledLineWidth * 2]);
            ctx.beginPath();
            ctx.moveTo(kneeCenter.x, kneeCenter.y);
            ctx.lineTo(mechPoint.x, mechPoint.y);
            ctx.stroke();
            ctx.setLineDash([]);
        }

        // 2. Tibia Mechanical Axis (Red)
        if (visibleLandmarkSets.has('tibiaMechanicalAxis') && tibiaMechanicalAxisPoint && kneeCenter) {
            ctx.strokeStyle = LANDMARK_COLORS.tibiaMechanicalAxis;
            ctx.lineWidth = scaledLineWidth;
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(tibiaMechanicalAxisPoint.x, tibiaMechanicalAxisPoint.y);
            ctx.lineTo(kneeCenter.x, kneeCenter.y);
            ctx.stroke();

            ctx.fillStyle = LANDMARK_COLORS.tibiaMechanicalAxis;
            ctx.beginPath(); ctx.arc(tibiaMechanicalAxisPoint.x, tibiaMechanicalAxisPoint.y, scaledRadius, 0, Math.PI * 2); ctx.fill();
            if (!visibleLandmarkSets.has('femurAnatomicAxis')) {
                ctx.beginPath(); ctx.arc(kneeCenter.x, kneeCenter.y, scaledRadius, 0, Math.PI * 2); ctx.fill();
            }
        }

        // 3. Femoral Joint Line (Blue) with M/L labels
        if (visibleLandmarkSets.has('femoralJointLine') && femoralMedial && femoralLateral) {
            ctx.strokeStyle = LANDMARK_COLORS.femoralJointLine;
            ctx.lineWidth = scaledLineWidth;
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(femoralMedial.x, femoralMedial.y);
            ctx.lineTo(femoralLateral.x, femoralLateral.y);
            ctx.stroke();

            ctx.fillStyle = LANDMARK_COLORS.femoralJointLine;
            [femoralMedial, femoralLateral].forEach(p => {
                ctx.beginPath(); ctx.arc(p.x, p.y, scaledRadius, 0, Math.PI * 2); ctx.fill();
            });

            if (kneeCenter) {
                const { medial, lateral } = resolveMedialLateral(femoralMedial, femoralLateral, kneeCenter, legSide);
                const baseOffset = 15;
                const scaledOffset = baseOffset / (zoom * scaleX);
                const mOffsetX = medial.x <= lateral.x ? -scaledOffset * 2 : scaledOffset;
                const lOffsetX = lateral.x <= medial.x ? -scaledOffset * 2 : scaledOffset;
                const boxWidth = 20 / (zoom * scaleX);
                const boxHeight = 22 / (zoom * scaleX);

                ctx.fillStyle = 'rgba(29, 29, 31, 0.85)';
                ctx.fillRect(medial.x + mOffsetX - 4 / (zoom * scaleX), medial.y - 10 / (zoom * scaleX), boxWidth, boxHeight);
                ctx.fillRect(lateral.x + lOffsetX - 4 / (zoom * scaleX), lateral.y - 10 / (zoom * scaleX), boxWidth, boxHeight);

                ctx.fillStyle = '#ffffff';
                ctx.font = `bold ${scaledFontSize}px Inter, sans-serif`;
                ctx.fillText('M', medial.x + mOffsetX, medial.y + 6 / (zoom * scaleX));
                ctx.fillText('L', lateral.x + lOffsetX, lateral.y + 6 / (zoom * scaleX));
            }
        }

        // 4. Tibial Joint Line (Yellow) with M/L labels
        if (visibleLandmarkSets.has('tibialJointLine') && tibialMedial && tibialLateral) {
            ctx.strokeStyle = LANDMARK_COLORS.tibialJointLine;
            ctx.lineWidth = scaledLineWidth;
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(tibialMedial.x, tibialMedial.y);
            ctx.lineTo(tibialLateral.x, tibialLateral.y);
            ctx.stroke();

            ctx.fillStyle = LANDMARK_COLORS.tibialJointLine;
            [tibialMedial, tibialLateral].forEach(p => {
                ctx.beginPath(); ctx.arc(p.x, p.y, scaledRadius, 0, Math.PI * 2); ctx.fill();
            });

            if (kneeCenter) {
                const { medial, lateral } = resolveMedialLateral(tibialMedial, tibialLateral, kneeCenter, legSide);
                const baseOffset = 15;
                const scaledOffset = baseOffset / (zoom * scaleX);
                const tmOffsetX = medial.x <= lateral.x ? -scaledOffset * 2 : scaledOffset;
                const tlOffsetX = lateral.x <= medial.x ? -scaledOffset * 2 : scaledOffset;
                const boxWidth = 20 / (zoom * scaleX);
                const boxHeight = 22 / (zoom * scaleX);

                ctx.fillStyle = 'rgba(29, 29, 31, 0.85)';
                ctx.fillRect(medial.x + tmOffsetX - 4 / (zoom * scaleX), medial.y + 10 / (zoom * scaleX), boxWidth, boxHeight);
                ctx.fillRect(lateral.x + tlOffsetX - 4 / (zoom * scaleX), lateral.y + 10 / (zoom * scaleX), boxWidth, boxHeight);

                ctx.fillStyle = '#ffffff';
                ctx.font = `bold ${scaledFontSize}px Inter, sans-serif`;
                ctx.fillText('M', medial.x + tmOffsetX, medial.y + 26 / (zoom * scaleX));
                ctx.fillText('L', lateral.x + tlOffsetX, lateral.y + 26 / (zoom * scaleX));
            }
        }

        ctx.restore();
    }, [landmarks, visibleLandmarkSets, legSide, zoom, panOffset]);

    useEffect(() => { draw(); }, [draw]);

    useEffect(() => {
        const handleResize = () => {
            const now = Date.now();
            if (now - lastResizeTimeRef.current < 50) return;
            lastResizeTimeRef.current = now;

            const viewer = viewerRef.current;
            const canvas = canvasRef.current;
            const image = imageRef.current;
            if (!viewer || !canvas || !image) return;
            if (!image.complete || !image.naturalWidth) return;

            const dpr = window.devicePixelRatio || 1;
            const rect = viewer.getBoundingClientRect();

            canvas.style.width = `${rect.width}px`;
            canvas.style.height = `${rect.height}px`;
            canvas.width = rect.width * dpr;
            canvas.height = rect.height * dpr;

            const ctx = canvas.getContext('2d');
            if (ctx) ctx.scale(dpr, dpr);

            const availableWidth = viewer.clientWidth - 32;
            const availableHeight = viewer.clientHeight - 32;
            const aspect = image.naturalWidth / image.naturalHeight;

            let displayWidth = availableHeight * aspect;
            let displayHeight = availableHeight;
            if (displayWidth > availableWidth) {
                displayWidth = availableWidth;
                displayHeight = displayWidth / aspect;
            }

            image.style.width = `${displayWidth}px`;
            image.style.height = `${displayHeight}px`;

            requestAnimationFrame(draw);
        };

        const imgElement = imageRef.current;
        if (imgElement) {
            imgElement.addEventListener('load', handleResize);
            if (imgElement.complete && imgElement.naturalWidth > 0) {
                handleResize();
            }
        }
        window.addEventListener('resize', handleResize);
        return () => {
            if (imgElement) imgElement.removeEventListener('load', handleResize);
            window.removeEventListener('resize', handleResize);
        };
    }, [draw, setLandmarks]);

    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            const reader = new FileReader();
            reader.onload = (event) => {
                if (event.target?.result) {
                    setPostOpShortLegImage(event.target.result as string);
                    setFileName(file.name);
                }
            };
            reader.readAsDataURL(file);
        }
    };

    const getStableCoordinates = useCallback((clientX: number, clientY: number) => {
        const viewer = viewerRef.current;
        const image = imageRef.current;
        if (!viewer || !image) return { x: 0, y: 0 };

        const currentZoom = zoomRef.current;
        const currentPan = panOffsetRef.current;

        const viewerRect = viewer.getBoundingClientRect();
        const viewerCenterX = viewerRect.left + viewerRect.width / 2;
        const viewerCenterY = viewerRect.top + viewerRect.height / 2;

        const dx = clientX - viewerCenterX;
        const dy = clientY - viewerCenterY;

        const unzoomedX = (dx - currentPan.x) / currentZoom;
        const unzoomedY = (dy - currentPan.y) / currentZoom;

        const imgW = parseFloat(image.style.width) || 0;
        const imgH = parseFloat(image.style.height) || 0;

        const imageDisplayNameX = unzoomedX + imgW / 2;
        const imageDisplayNameY = unzoomedY + imgH / 2;

        const scaleX = image.naturalWidth ? imgW / image.naturalWidth : 1;
        const scaleY = image.naturalHeight ? imgH / image.naturalHeight : 1;

        return {
            x: imageDisplayNameX / scaleX,
            y: imageDisplayNameY / scaleY,
        };
    }, []);

    const updatePip = useCallback(() => {
        const key = draggingPointRef.current;
        const image = imageRef.current;
        const canvas = canvasRef.current;
        const pipCanvas = pipCanvasRef.current;
        if (!key || !landmarks[key] || !image || !canvas || !pipCanvas) return;

        const pos = landmarks[key];
        const pipCtx = pipCanvas.getContext('2d');
        if (!pipCtx) return;

        const zoomLevel = 2.5;
        const sourceSize = pipCanvas.width / zoomLevel;
        pipCtx.fillStyle = 'black';
        pipCtx.fillRect(0, 0, pipCanvas.width, pipCanvas.height);

        pipCtx.drawImage(image, pos.x - (sourceSize / 2), pos.y - (sourceSize / 2), sourceSize, sourceSize, 0, 0, pipCanvas.width, pipCanvas.height);
        pipCtx.strokeStyle = '#fdd835'; pipCtx.lineWidth = 1; pipCtx.beginPath();
        pipCtx.moveTo(pipCanvas.width / 2, 0); pipCtx.lineTo(pipCanvas.width / 2, pipCanvas.height);
        pipCtx.moveTo(0, pipCanvas.height / 2); pipCtx.lineTo(pipCanvas.width, pipCanvas.height / 2);
        pipCtx.stroke();
    }, [landmarks]);

    const isLandmarkVisible = useCallback((key: string) => {
        if (key === 'kneeCenter') {
            return visibleLandmarkSets.has('femurAnatomicAxis') || visibleLandmarkSets.has('tibiaMechanicalAxis');
        }
        const setKey = landmarkToSetMap[key];
        return setKey ? visibleLandmarkSets.has(setKey) : false;
    }, [visibleLandmarkSets]);

    const handleMouseDown = useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
        const pos = getStableCoordinates(e.clientX, e.clientY);

        const image = imageRef.current;
        const imgW = parseFloat(image?.style.width || "0");
        const scaleX = (image?.naturalWidth && imgW) ? imgW / image.naturalWidth : 1;

        const scaledHitRadius = (BASE_HANDLE_RADIUS + 24) / (zoom * scaleX);
        const hitRadiusSq = scaledHitRadius ** 2;

        let minDistSq = hitRadiusSq;
        let closestKey: string | null = null;
        for (const key in landmarks) {
            if (!isLandmarkVisible(key)) continue;
            const landmarkPoint = landmarks[key];
            if (landmarkPoint) {
                const distSq = (landmarkPoint.x - pos.x) ** 2 + (landmarkPoint.y - pos.y) ** 2;
                if (distSq < minDistSq) {
                    minDistSq = distSq;
                    closestKey = key;
                }
            }
        }
        if (closestKey) {
            draggingPointRef.current = closestKey;
        } else if (zoom > 1) {
            isPanningRef.current = true;
            panStartRef.current = { x: e.clientX - panOffset.x, y: e.clientY - panOffset.y };
        }
    }, [landmarks, getStableCoordinates, zoom, panOffset, isLandmarkVisible]);

    const handleMouseMove = useCallback((e: MouseEvent) => {
        if (isPanningRef.current) {
            setPanOffset({
                x: e.clientX - panStartRef.current.x,
                y: e.clientY - panStartRef.current.y
            });
            return;
        }

        if (!draggingPointRef.current) return;
        const pos = getStableCoordinates(e.clientX, e.clientY);
        setLandmarks(prev => ({ ...prev, [draggingPointRef.current!]: pos }));
        updatePip();
    }, [updatePip, getStableCoordinates, setLandmarks]);

    const handleMouseUp = useCallback(() => {
        draggingPointRef.current = null;
        isPanningRef.current = false;
    }, []);

    const handleTouchStart = (e: React.TouchEvent<HTMLCanvasElement>) => {
        e.preventDefault();
        if (e.touches.length === 2) {
            const dist = Math.hypot(
                e.touches[0].clientX - e.touches[1].clientX,
                e.touches[0].clientY - e.touches[1].clientY
            );
            initialPinchDistanceRef.current = dist;
            initialInitialPinchZoomRef.current = zoom;
            initialPanOffsetRef.current = { ...panOffset };
            isPanningRef.current = true;
            panStartRef.current = {
                x: (e.touches[0].clientX + e.touches[1].clientX) / 2 - panOffset.x,
                y: (e.touches[0].clientY + e.touches[1].clientY) / 2 - panOffset.y
            };
            return;
        }

        const touch = e.touches[0];
        if (!touch) return;
        const pos = getStableCoordinates(touch.clientX, touch.clientY);

        const image = imageRef.current;
        const imgW = parseFloat(image?.style.width || "0");
        const scaleX = (image?.naturalWidth && imgW) ? imgW / image.naturalWidth : 1;

        const scaledHitRadius = (BASE_HANDLE_RADIUS + 24) / (zoom * scaleX);
        const hitRadiusSq = scaledHitRadius ** 2;

        let minDistSq = hitRadiusSq;
        let closestKey: string | null = null;

        for (const key in landmarks) {
            if (!isLandmarkVisible(key)) continue;
            const point = landmarks[key];
            if (point) {
                const distSq = (point.x - pos.x) ** 2 + (point.y - pos.y) ** 2;
                if (distSq < minDistSq) {
                    minDistSq = distSq;
                    closestKey = key;
                }
            }
        }
        if (closestKey) {
            draggingPointRef.current = closestKey;
            isPanningRef.current = false;
        } else if (zoom > 1) {
            isPanningRef.current = true;
            panStartRef.current = { x: touch.clientX - panOffset.x, y: touch.clientY - panOffset.y };
        }
    };

    const handleTouchMove = useCallback((e: TouchEvent) => {
        if (e.touches.length === 2 && initialPinchDistanceRef.current !== null) {
            e.preventDefault();
            const dist = Math.hypot(
                e.touches[0].clientX - e.touches[1].clientX,
                e.touches[0].clientY - e.touches[1].clientY
            );
            const scale = dist / initialPinchDistanceRef.current;
            const newZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, initialInitialPinchZoomRef.current * scale));
            setZoom(newZoom);

            if (isPanningRef.current) {
                const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
                const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
                setPanOffset({
                    x: midX - panStartRef.current.x,
                    y: midY - panStartRef.current.y
                });
            }
            return;
        }

        if (isPanningRef.current) {
            e.preventDefault();
            const touch = e.touches[0];
            setPanOffset({
                x: touch.clientX - panStartRef.current.x,
                y: touch.clientY - panStartRef.current.y
            });
            return;
        }

        if (!draggingPointRef.current) return;
        e.preventDefault();

        const touch = e.touches[0];
        if (!touch) return;
        const pos = getStableCoordinates(touch.clientX, touch.clientY);
        setLandmarks(prev => ({ ...prev, [draggingPointRef.current!]: pos }));
        updatePip();
    }, [updatePip, getStableCoordinates, setLandmarks]);

    const handleTouchEnd = useCallback(() => {
        draggingPointRef.current = null;
        initialPinchDistanceRef.current = null;
        isPanningRef.current = false;
    }, []);

    const handlePipStart = (e: React.MouseEvent | React.TouchEvent) => {
        e.preventDefault();
        isDraggingPipRef.current = true;

        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;

        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        pipDragOffset.current = {
            x: clientX - rect.left,
            y: clientY - rect.top,
        };
    };

    const handlePipMove = useCallback((e: MouseEvent | TouchEvent) => {
        if (!isDraggingPipRef.current) return;

        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;

        const viewer = pipViewerRef.current?.parentElement;
        if (!viewer) return;

        const viewerRect = viewer.getBoundingClientRect();
        const pipSize = 128;

        let newX = clientX - viewerRect.left - pipDragOffset.current.x;
        let newY = clientY - viewerRect.top - pipDragOffset.current.y;

        newX = Math.max(10, Math.min(newX, viewerRect.width - pipSize - 10));
        newY = Math.max(10, Math.min(newY, viewerRect.height - pipSize - 10));

        setPipPosition({ x: newX, y: newY });
    }, []);

    useEffect(() => {
        const stopPip = () => { isDraggingPipRef.current = false; };
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
        window.addEventListener('mousemove', handlePipMove);
        window.addEventListener('mouseup', stopPip);

        window.addEventListener('touchmove', handleTouchMove, { passive: false });
        window.addEventListener('touchend', handleTouchEnd);
        window.addEventListener('touchcancel', handleTouchEnd);
        window.addEventListener('touchmove', handlePipMove, { passive: false });
        window.addEventListener('touchend', stopPip);

        return () => {
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            window.removeEventListener('mousemove', handlePipMove);
            window.removeEventListener('mouseup', stopPip);

            window.removeEventListener('touchmove', handleTouchMove);
            window.removeEventListener('touchend', handleTouchEnd);
            window.removeEventListener('touchcancel', handleTouchEnd);
            window.removeEventListener('touchmove', handlePipMove);
            window.removeEventListener('touchend', stopPip);
        };
    }, [handleMouseMove, handleMouseUp, handleTouchMove, handleTouchEnd, handlePipMove]);

    const toggleLandmarkSet = (setName: keyof typeof LANDMARK_COLORS) => {
        const newSets = new Set(visibleLandmarkSets);
        if (newSets.has(setName)) {
            newSets.delete(setName);
        } else {
            newSets.add(setName);
            if (setName === 'femoralJointLine' || setName === 'tibialJointLine') {
                const canvas = canvasRef.current;
                if (canvas) {
                    setZoom(2.2);
                    setPanOffset({ x: 0, y: -canvas.height * 0.1 });
                }
            }
        }
        setVisibleLandmarkSets(newSets);
    };

    const landmarkButtons: { key: keyof typeof LANDMARK_COLORS; text: string }[] = [
        { key: 'femurAnatomicAxis', text: 'Femur Anatomic Axis' },
        { key: 'tibiaMechanicalAxis', text: 'Tibia Mechanical Axis' },
        { key: 'femoralJointLine', text: 'Femoral Articulating Line' },
        { key: 'tibialJointLine', text: 'Tibial Articulating Line' },
    ];

    const handleResetAll = () => {
        if (canvasRef.current) resetLandmarks(canvasRef.current);
        setVisibleLandmarkSets(new Set());
        setResults({ ldfa: null, mpta: null, ahka: null, mhka: null, jlo: null, femurType: '--', cpak: '--', cut: '--', tibialCut: '--', obliquity: null });
    };

    return (
        <div className="relative flex flex-col h-full rounded-lg">
            <CameraModal isOpen={isCameraOpen} onClose={() => setIsCameraOpen(false)} onCapture={(dataUrl) => { setPostOpShortLegImage(dataUrl); setFileName('Camera Capture'); }} />
            <div className="grid grid-cols-1 lg:grid-cols-[70fr_30fr] gap-4 flex-grow h-full min-h-0 lg:max-h-full overflow-visible lg:overflow-hidden pb-4">
                {/* Viewer - Left side (70%) */}
                <div className="relative w-full h-full min-h-[28.125rem] lg:min-h-0 lg:max-h-full bg-black border border-[#333333] rounded-lg flex items-center justify-center overflow-hidden order-1 lg:order-none">
                    <div className="absolute inset-0 bg-noise opacity-[0.02] pointer-events-none" />
                    {zoom > 1 && (<div className="absolute top-4 left-1/2 -translate-x-1/2 z-30 bg-yellow-500/90 text-black px-4 py-1 rounded-full font-bold shadow-lg">Drag to pan • Zoom: {(zoom * 100).toFixed(0)}%</div>)}
                    {isDisplayableImage(postOpShortLegImage) && <div className="absolute top-3 right-3 z-20 flex flex-col gap-2">
                        <button onClick={zoomIn} className="bg-black/70 px-3 py-1 rounded"> ＋ </button>
                        <button onClick={zoomOut} className="bg-black/70 px-3 py-1 rounded"> － </button>
                        <button onClick={resetZoom} className="bg-black/70 px-2 py-1 rounded text-xs">Reset</button>
                    </div>}
                    {!postOpShortLegImage ? (
                        <div className="text-center text-gray-400 cursor-pointer p-10 border-2 border-dashed border-gray-600 rounded-lg hover:bg-white/5 transition" onClick={() => document.getElementById('short-leg-postop-xray-upload')?.click()}>
                            <p className="text-xl font-bold">Upload an X-ray to begin</p>
                            <p className="text-sm mt-2 opacity-70">Tap here or use the controls on the right</p>
                        </div>
                    ) : !isDisplayableImage(postOpShortLegImage) ? (
                        <div className="text-center p-10 border-2 border-dashed border-yellow-700/50 rounded-lg bg-yellow-900/10">
                            <p className="text-xl font-bold text-yellow-500">X-ray unavailable offline</p>
                            <p className="text-sm mt-2 text-yellow-600/70">Reconnect to the internet and reopen this plan to view</p>
                        </div>
                    ) : (
                        <>
                            <div ref={viewerRef} className="relative w-full h-full max-h-full flex items-center justify-center overflow-hidden"
                                onMouseDown={(e) => {
                                    if (zoom > 1 && !draggingPointRef.current) {
                                        e.preventDefault();
                                        isPanningRef.current = true;
                                        panStartRef.current = { x: e.clientX - panOffset.x, y: e.clientY - panOffset.y };
                                    }
                                }}
                                onMouseUp={() => { isPanningRef.current = false; }}
                                onMouseLeave={() => { isPanningRef.current = false; }}
                                style={{ cursor: zoom > 1 ? (isPanningRef.current ? 'grabbing' : 'grab') : 'default' }}>
                                {/* Angle Values - Always displayed on Right Side */}
                                {(results.ldfa != null || results.mpta != null || results.mhka != null) && (
                                    <div className="absolute right-3 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-2 pointer-events-none">
                                        {results.ldfa != null && (
                                            <div className="bg-[#1a1a1a]/90 border border-[#333] px-3 py-1.5 rounded text-white font-bold text-sm">
                                                LDFA: {results.ldfa.toFixed(1)}°
                                            </div>
                                        )}
                                        {results.mpta != null && (
                                            <div className="bg-[#1a1a1a]/90 border border-[#333] px-3 py-1.5 rounded text-white font-bold text-sm">
                                                MPTA: {results.mpta.toFixed(1)}°
                                            </div>
                                        )}
                                        {results.mhka != null && (
                                            <div className="bg-[#1a1a1a]/90 border border-[#333] px-3 py-1.5 rounded text-white font-bold text-sm">
                                                mHKA: {results.mhka.toFixed(1)}°
                                            </div>
                                        )}
                                        {results.ahka != null && (
                                            <div className="bg-[#1a1a1a]/90 border border-[#333] px-3 py-1.5 rounded text-white font-bold text-sm">
                                                aHKA: {results.ahka.toFixed(1)}°
                                            </div>
                                        )}
                                    </div>
                                )}
                                <div className="relative flex items-center justify-center" style={{ transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoom})`, transformOrigin: 'center center', willChange: 'transform' }}>
                                    <img ref={imageRef} src={postOpShortLegImage} alt="Post-op Short Leg X-ray" className="block max-w-none"
                                        style={{ pointerEvents: 'none', userSelect: 'none' }}
                                        onLoad={() => {
                                            lastResizeTimeRef.current = 0;
                                            window.dispatchEvent(new Event('resize'));
                                            if (Object.keys(landmarks).length === 0 && canvasRef.current) resetLandmarks(canvasRef.current);
                                        }}
                                    />
                                </div>
                                <canvas ref={canvasRef} onTouchStart={handleTouchStart} className="absolute inset-0 w-full h-full cursor-crosshair touch-none" style={{ pointerEvents: 'auto' }} onMouseDown={handleMouseDown} />
                            </div>
                            <div ref={pipViewerRef} onMouseDown={handlePipStart}
                                onTouchStart={handlePipStart} className="absolute w-44 h-44 rounded-full border-4 border-cyan-400 bg-black shadow-[0_0_30px_rgba(34,211,238,0.3)] cursor-grab touch-none z-50" style={{ top: pipPosition.y, left: pipPosition.x, willChange: 'top, left', transition: 'none' }}>
                                <canvas ref={pipCanvasRef} width={176} height={176} className="rounded-full"></canvas>
                                <div className="absolute inset-0 rounded-full border-2 border-cyan-400/30 pointer-events-none" />
                            </div>
                        </>
                    )}
                </div>

                {/* Controls - Right side (30%) */}
                <div className="flex flex-col space-y-1.5 h-full overflow-y-auto pr-1 order-2 lg:order-none">
                    <div className="shrink-0">
                        <section className="relative z-10">
                            <h3 className="text-sm font-semibold mb-2 text-gray-400 uppercase tracking-wider">Upload X-ray</h3>
                            <div className="grid grid-cols-2 gap-2">
                                <label htmlFor="short-leg-postop-xray-upload" className="cursor-pointer text-center py-3 rounded-lg bg-[#252525] border border-[#333333] hover:bg-[#333333] hover:border-[#6D282C] transition-all text-sm font-medium text-gray-300">
                                    <span>📁 File</span>
                                </label>
                                <input id="short-leg-postop-xray-upload" type="file" accept="image/*" className="hidden" onChange={handleFileUpload} />
                                <button onClick={() => setIsCameraOpen(true)} className="py-3 rounded-lg bg-[#252525] border border-[#333333] hover:bg-[#333333] hover:border-[#6D282C] transition-all text-sm font-medium text-gray-300">
                                    📷 Camera
                                </button>
                            </div>
                            <p className="text-xs text-gray-500 mt-2 truncate">{fileName}</p>
                            <p className="text-gray-500 text-[0.625rem]">Side: <span className="text-[#E0E0E0] font-bold uppercase">{legSide}</span> • VCA: <span className="text-[#E0E0E0] font-bold">{VCA_DEGREES}°</span></p>
                        </section>
                    </div>

                    <div className="flex-grow flex flex-col min-h-0">
                        <div className="flex justify-between items-center mb-1">
                            <h4 className="text-sm font-semibold text-[#E0E0E0] uppercase">Markings</h4>
                            <button onClick={handleResetAll} className="text-[0.625rem] text-red-400 hover:text-red-300 uppercase font-bold tracking-wider">Reset</button>
                        </div>
                        <div className="flex-grow overflow-y-auto space-y-1 pr-1 custom-scrollbar">
                            {landmarkButtons.map((btn, idx) => {
                                const isSelected = visibleLandmarkSets.has(btn.key);
                                const btnColor = LANDMARK_COLORS[btn.key];
                                return (
                                    <button
                                        key={btn.key}
                                        onClick={() => toggleLandmarkSet(btn.key)}
                                        className={`group relative w-full py-3 px-4 text-sm font-semibold rounded-lg border transition-all text-left flex items-center gap-3
                                            ${isSelected
                                                ? 'bg-[#1a1a1a] border-[#333] text-white shadow-lg'
                                                : 'bg-[#252525] border-[#333333] hover:bg-[#333333] hover:border-[#6D282C]/50 text-gray-300'}`}>
                                        <span
                                            className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-all"
                                            style={{
                                                backgroundColor: isSelected ? btnColor : 'transparent',
                                                borderColor: btnColor,
                                                color: isSelected ? '#fff' : btnColor
                                            }}
                                        >
                                            {isSelected ? '✓' : idx + 1}
                                        </span>
                                        <span>{btn.text}</span>
                                        {isSelected && (
                                            <div
                                                className="absolute right-3 w-2 h-2 rounded-full animate-pulse"
                                                style={{ backgroundColor: btnColor }}
                                            />
                                        )}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="shrink-0 grid grid-cols-2 gap-0.5 pt-0.5 border-t border-[#333333]">
                        <ResultItem label="mHKA" value={results.mhka != null ? results.mhka.toFixed(1) + '°' : '--'} />
                        <ResultItem label="LDFA" value={results.ldfa != null ? results.ldfa.toFixed(1) + '°' : '--'} />
                        <ResultItem label="MPTA" value={results.mpta != null ? results.mpta.toFixed(1) + '°' : '--'} />
                        <ResultItem label="aHKA" value={results.ahka != null ? results.ahka.toFixed(1) + '°' : '--'} />
                        <div className="col-span-2">
                            <ResultItem label="JLO" value={results.jlo != null ? results.jlo.toFixed(1) + '°' : '--'} />
                        </div>
                        <div className="col-span-2">
                            <ResultItem label="CPAK Type" value={results.cpak && results.cpak !== '--' ? `CPAK ${results.cpak}` : '--'} large={true} />
                        </div>
                        <div className="col-span-2">
                            <ResultItem label="Femur Type" value={results.femurType || getFemurType(results.ldfa ?? null)} large={true} />
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

const ShortLegPostOpVerificationPage: React.FC = () => {
    const { setPage, valgusCanvasDataUrl, valgusImageSrc, valgusResults } = useAppContext();

    const preOpXray = isDisplayableImage(valgusCanvasDataUrl)
        ? valgusCanvasDataUrl
        : isDisplayableImage(valgusImageSrc)
            ? valgusImageSrc
            : null;
    const hasPreOpRef = !!(valgusCanvasDataUrl || valgusImageSrc);

    return (
        <div className="relative flex flex-col h-full overflow-y-auto lg:overflow-hidden bg-gradient-to-br from-[#1E1E1E] to-[#121212]">
            {/* Cinematic Lighting */}
            <div className="fixed top-[-30%] left-1/2 transform -translate-x-1/2 w-[80vw] h-[80vw] bg-cyan-900/5 rounded-full blur-[150px] pointer-events-none" />
            <div className="fixed top-[-10%] left-1/2 transform -translate-x-1/2 w-[40vw] h-[40vw] bg-white/3 rounded-full blur-[100px] pointer-events-none" />

            <div className="flex justify-between items-center mb-1 no-print px-2 relative z-10">
                <h2 className="text-3xl font-bold text-[#E0E0E0] uppercase">Short Leg Result Verification</h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-[30fr_70fr] gap-4 flex-grow min-h-0 px-0.5 pb-0 relative z-10 overflow-visible lg:overflow-hidden">
                {/* Column 1: Pre-op */}
                <div className="relative bg-[#1a1a1a] border border-[#333333] p-2 rounded-lg flex flex-col min-h-[25rem] lg:min-h-0 lg:max-h-full overflow-visible lg:overflow-hidden">
                    <div className="absolute inset-0 bg-noise opacity-[0.02] pointer-events-none rounded-lg" />
                    <h3 className="text-sm font-bold text-center text-[#E0E0E0] uppercase tracking-wider bg-[#252525] py-0.5 rounded relative z-10 shrink-0">Pre-Op Analysis</h3>
                    <div className="w-full flex-grow min-h-0 max-h-full bg-black rounded-lg border border-[#333333] relative z-10 my-0.5 overflow-hidden flex items-center justify-center">
                        {preOpXray ? (
                            <img src={preOpXray} alt="Pre-op Short Leg Analysis" className="absolute inset-0 m-auto max-w-full max-h-full object-contain" />
                        ) : hasPreOpRef ? (
                            <div className="p-3 text-center">
                                <p className="text-xs text-yellow-500 font-semibold">X-ray unavailable offline</p>
                            </div>
                        ) : (
                            <p className="text-sm text-gray-500 italic">No pre-op image available.</p>
                        )}
                    </div>
                    <div className="mt-auto grid grid-cols-2 gap-0.5 text-center relative z-10 shrink-0">
                        <div className="bg-[#252525] p-1 rounded-lg border border-[#6D282C]/50">
                            <p className="text-[0.5rem] text-[#ff8fa3] font-bold uppercase">Pre-Op CPAK</p>
                            <p className="font-bold text-base text-[#ff8fa3]">CPAK {valgusResults.cpak || '--'}</p>
                        </div>
                        <div className="bg-[#252525] p-1 rounded-lg border border-[#6D282C]/50">
                            <p className="text-[0.5rem] text-[#ff8fa3] font-bold uppercase">Pre-Op Femur Type</p>
                            <p className="font-bold text-base text-[#ff8fa3]">{valgusResults.femurType || getFemurType(valgusResults.ldfa)}</p>
                        </div>
                    </div>
                </div>

                {/* Column 2: Post-op */}
                <div className="relative bg-[#1a1a1a] border border-[#333333] p-2 rounded-lg flex flex-col min-h-[43.75rem] lg:min-h-0 lg:max-h-full overflow-visible lg:overflow-hidden">
                    <div className="absolute inset-0 bg-noise opacity-[0.02] pointer-events-none rounded-lg" />
                    <h3 className="text-sm font-bold text-center text-[#E0E0E0] uppercase tracking-wider bg-[#252525] py-0.5 rounded relative z-10 shrink-0">Post-Op Verification</h3>
                    <div className="flex-grow min-h-0 max-h-full relative mt-0.5 overflow-visible lg:overflow-hidden">
                        <ShortLegPostOpPlanner />
                    </div>
                </div>
            </div>

            <div className="pt-2 px-2 pb-2 relative z-10 shrink-0">
                <div className="flex justify-start w-full">
                    <button
                        onClick={() => setPage('case-management')}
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
                            BACK TO CASES
                        </span>
                        <div className="absolute top-0 left-0 w-1.5 h-1.5 border-t border-l border-gray-600 transition-colors group-hover:border-[#6D282C]/50" />
                        <div className="absolute bottom-0 right-0 w-1.5 h-1.5 border-b border-r border-gray-600 transition-colors group-hover:border-[#6D282C]/50" />
                    </button>
                </div>
            </div>
        </div>
    );
};

export default ShortLegPostOpVerificationPage;

