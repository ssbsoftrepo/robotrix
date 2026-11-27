import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useAppContext } from '../context/AppContext';
import { Landmarks, LegSide, Point, getFemurType } from '../types';
import { isDisplayableImage } from '../utils/storage';


const BASE_HANDLE_RADIUS = 6;
const BASE_LINE_WIDTH = 4;

const resolveMedialLateral = (
    p1: Point,
    p2: Point,
    _kneeCenter: Point,
    legSide: LegSide
) => {
    // Compare p1 and p2 directly with each other (never against kneeCenter / HKA line)
    const leftPoint = p1.x <= p2.x ? p1 : p2;
    const rightPoint = p1.x <= p2.x ? p2 : p1;

    // In radiological AP view (patient facing viewer):
    // Right Leg: Medial (inner, toward midline) is to the RIGHT (larger X)
    //            Lateral (outer, toward fibula) is to the LEFT (smaller X)
    // Left Leg:  Medial (inner, toward midline) is to the LEFT (smaller X)
    //            Lateral (outer, toward fibula) is to the RIGHT (larger X)
    const isRightLeg = legSide === 'right';

    return {
        medial: isRightLeg ? rightPoint : leftPoint,
        lateral: isRightLeg ? leftPoint : rightPoint,
    };
};
const classifyJloType = (jlo: number) => {
    if (jlo < 177) return 'APEX DISTAL';
    if (jlo > 183) return 'APEX PROXIMAL';
    return 'APEX NEUTRAL';
};


const LANDMARK_COLORS = {
    hkaLine: '#FF3B30',
    femurAnatomicAxis: '#34C759',
    femoralJointLine: '#007AFF',
    tibialJointLine: '#FFD60A',
};

const landmarkToSetMap: Record<string, string> = {
    hipCenter: 'hkaLine',
    kneeCenter: 'hkaLine',
    ankleCenter: 'hkaLine',
    femurAnatomicAxisPoint: 'femurAnatomicAxis',
    femoralMedial: 'femoralJointLine',
    femoralLateral: 'femoralJointLine',
    tibialMedial: 'tibialJointLine',
    tibialLateral: 'tibialJointLine',
};

const angleBetweenVectors = (v1: Point, v2: Point) => {
    const dot = v1.x * v2.x + v1.y * v2.y;
    const mag1 = Math.sqrt(v1.x ** 2 + v1.y ** 2);
    const mag2 = Math.sqrt(v2.x ** 2 + v2.y ** 2);
    if (mag1 === 0 || mag2 === 0) return 0;
    const cosTheta = Math.max(-1, Math.min(1, dot / (mag1 * mag2)));
    return Math.acos(cosTheta) * (180 / Math.PI);
};


const calculateLineAngle = (p1: Point, p2: Point, p3: Point, p4: Point, isLdfa: boolean, legSide: LegSide) => {
    // p1->p2 is the mechanical axis (e.g. hip->knee for LDFA, ankle->knee for MPTA)
    // p3 is Medial, p4 is Lateral on the joint line
    const axisVec = { x: p2.x - p1.x, y: p2.y - p1.y };
    const jointVec = { x: p4.x - p3.x, y: p4.y - p3.y }; // Medial to Lateral

    // We want the angle inside the bone, on the lateral side (LDFA) or medial side (MPTA).
    // Let's use atan2 to get the absolute angle between the lines.
    const thetaAxis = Math.atan2(axisVec.y, axisVec.x);
    let thetaJoint = Math.atan2(jointVec.y, jointVec.x);

    // Ensure we are taking the angle that corresponds to the correct side.
    // To do this robustly, we can calculate the 4 angles around the intersection,
    // and pick the one that is inside the bone and on the correct side.

    // Actually, we can just use the absolute angle between the axis and the lateral/medial vector.
    // For LDFA, we want the angle on the lateral side.
    // The vector from the joint center to the lateral point is what we need.
    // If p3=Medial, p4=Lateral, then joint center is approx (p3+p4)/2.
    // Vector to lateral is `p4 - center` = `(p4 - p3)/2`. So jointVec points towards Lateral.
    // For MPTA, we want the angle on the medial side.
    // Vector to medial is `p3 - center` = `(p3 - p4)/2` = `-jointVec`.

    // The axis points towards the joint (e.g. hip->knee or ankle->knee).
    // To get the angle INSIDE the bone, we need the axis vector pointing AWAY from the joint.
    // So we flip axisVec.
    const axisAway = { x: -axisVec.x, y: -axisVec.y };

    // The side vector points from center to the side of interest.
    const sideVec = isLdfa ? jointVec : { x: -jointVec.x, y: -jointVec.y };

    // Now just compute the angle between axisAway and sideVec!
    // Since sideVec might be pointing left or right depending on legSide, but it always points towards the correct anatomical side because p3=Medial, p4=Lateral.
    const dot = axisAway.x * sideVec.x + axisAway.y * sideVec.y;
    const mag1 = Math.sqrt(axisAway.x * axisAway.x + axisAway.y * axisAway.y);
    const mag2 = Math.sqrt(sideVec.x * sideVec.x + sideVec.y * sideVec.y);

    if (mag1 === 0 || mag2 === 0) return 0;

    let angle = Math.acos(Math.max(-1, Math.min(1, dot / (mag1 * mag2)))) * (180 / Math.PI);

    return angle;
};


const getLongLegCpakType = (ahka: number, jlo: number): string => {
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


const getLongLegValgusCut = (ldfa: number | null): string => {
    if (ldfa === null) return '--';
    if (ldfa > 92) return '2° valgus cut';
    if (ldfa > 91) return '3° valgus cut';
    if (ldfa > 88) return '4° valgus cut';
    if (ldfa > 87) return '5° valgus cut';
    if (ldfa > 86) return '6° valgus cut';
    return '6° valgus cut (Native LDFA out of boundary)';
};

const getRecommendedVarusCut = (mpta: number | null) => {
    if (mpta === null) return '--';
    if (mpta > 90) return '0° (neutral cut)';
    if (mpta > 88) return '1° varus cut';
    if (mpta > 87) return '2° varus cut';
    if (mpta > 85) return '3° varus cut';
    if (mpta > 84) return '4° varus cut';
    return '4° varus cut (Native MPTA out of boundary)';
};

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
            let next = { ...prev };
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

    if (!isOpen) return null;
    return (
        <div className="fixed inset-0 bg-black bg-opacity-75 z-50 flex items-center justify-center p-4">
            <div className="bg-[#1e1f20] border border-[#6D282C] p-4 rounded-lg relative w-full max-w-3xl text-center">
                {!capturedImage ? (
                    <>
                        <h3 className="text-xl font-semibold mb-4 uppercase">Live Capture with Alignment Grid</h3>
                        <div className="relative inline-block border-2 border-[#6D282C]">
                            <video ref={videoRef} autoPlay playsInline muted className="w-full h-auto rounded"></video>
                            <canvas ref={overlayRef} className="absolute top-0 left-0 w-full h-full"></canvas>
                        </div>
                        <div className="mt-4 flex justify-center space-x-4">
                            <button onClick={handleCapture} className="relative px-8 py-3 bg-[#6D282C] border border-[#893338] rounded-sm shadow-[0_4px_20px_rgba(109,40,44,0.4)] transition-all duration-300 ease-out hover:bg-[#893338] hover:border-[#a04046] hover:shadow-[0_0_30px_rgba(109,40,44,0.6)] active:scale-[0.98] text-white font-bold tracking-wide">Capture</button>
                            <button onClick={handleClose} className="relative px-8 py-3 bg-[#2a2b2c] border border-[#5f6368] rounded-sm shadow-[0_2px_10px_rgba(0,0,0,0.3)] transition-all duration-300 ease-out hover:bg-[#3a3b3c] hover:border-[#777] active:scale-[0.98] text-white font-bold tracking-wide">Cancel</button>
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
                            <button onClick={handleCropSave} className="relative px-8 py-3 bg-[#6D282C] border border-[#893338] rounded-sm shadow-[0_4px_20px_rgba(109,40,44,0.4)] transition-all duration-300 ease-out hover:bg-[#893338] hover:border-[#a04046] hover:shadow-[0_0_30px_rgba(109,40,44,0.6)] active:scale-[0.98] text-white font-bold tracking-wide">Finalize Crop</button>
                            <button onClick={() => { if (capturedImage?.startsWith('blob:')) URL.revokeObjectURL(capturedImage); setCapturedImage(null); }} className="relative px-8 py-3 bg-[#2a2b2c] border border-[#5f6368] rounded-sm shadow-[0_2px_10px_rgba(0,0,0,0.3)] transition-all duration-300 ease-out hover:bg-[#3a3b3c] hover:border-[#777] active:scale-[0.98] text-white font-bold tracking-wide">Retake</button>
                            <button onClick={handleClose} className="relative px-8 py-3 bg-[#2a2b2c] border border-[#5f6368] rounded-sm shadow-[0_2px_10px_rgba(0,0,0,0.3)] transition-all duration-300 ease-out hover:bg-[#3a3b3c] hover:border-[#777] active:scale-[0.98] text-white font-bold tracking-wide">Cancel</button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
};


const LandmarkGuideImage: React.FC<{ landmarkKey: string | null }> = ({ landmarkKey }) => {
    if (!landmarkKey) {
        return (
            <div className="flex items-center justify-center py-6 text-gray-500 text-xs text-center">
                <p>Select a workflow step to see its anatomical guide</p>
            </div>
        );
    }

    const guides: Record<string, { title: string; description: string; image: string }> = {
        hkaLine: {
            title: '1. Hip-Knee-Ankle Axis (HKA)',
            description: 'To define the HKA, connect the hip center to the knee center and extend the line to the ankle center.',
            image: '/guides/guide_hka.jpg',
        },
        femurAnatomicAxis: {
            title: '2. Femoral Anatomical Axis',
            description: 'To define the femoral anatomical axis, position one end of the line at the center of the femoral canal and the other end at the center of the knee joint.',
            image: '/guides/guide_femur_axis.jpg',
        },
        femoralJointLine: {
            title: '3. Femoral Joint Line',
            description: 'To define the femoral joint line, place one end of the line at the most distal point of the medial femoral condyle and extend the other end to the most distal point of the lateral femoral condyle.',
            image: '/guides/guide_femoral_joint.jpg',
        },
        tibialJointLine: {
            title: '4. Tibial Joint Line',
            description: 'To define the tibial joint line, place one end of the line on the medial tibial plateau and extend the other end to the lateral tibial plateau.',
            image: '/guides/guide_tibial_joint.jpg',
        },
    };

    const guide = guides[landmarkKey];
    if (!guide) {
        return (
            <div className="flex items-center justify-center py-6 text-gray-500 text-xs text-center">
                <p>No guide available for this step</p>
            </div>
        );
    }

    const titleColor = LANDMARK_COLORS[landmarkKey as keyof typeof LANDMARK_COLORS] || '#38bdf8';

    return (
        <div className="flex flex-col items-center gap-1.5 w-full pb-1">
            <h5 className="text-xs font-bold text-center tracking-wide w-full shrink-0" style={{ color: titleColor }}>
                {guide.title}
            </h5>
            <div className="w-full h-64 bg-black rounded-lg p-2 border border-[#333333] flex items-center justify-center overflow-hidden shrink-0 shadow-inner">
                <img
                    src={guide.image}
                    alt={guide.title}
                    className="max-h-full max-w-full object-contain"
                    draggable={false}
                />
            </div>
            <p className="text-xs text-gray-300 leading-relaxed text-center font-medium px-1">
                {guide.description}
            </p>
        </div>
    );
};

const LongLegPlannerPage: React.FC = () => {
    const {
        legSide, setLegSide,
        longLegImageSrc, setLongLegImageSrc,
        setLongLegResults, longLegResults,
        setLongLegCanvasDataUrl, setPage,
        longLegLandmarks, setLongLegLandmarks,
        ldfaMode,
        kneeType,
        setFemurBoundary, setTibiaBoundary,
        setFemoralCutSim, setTibialCutSim,
        setAppliedFemoralCutSim, setAppliedTibialCutSim,
        setPlannerType
    } = useAppContext();

    const [fileName, setFileName] = useState('No file chosen');
    const [uploadMethod, setUploadMethod] = useState<'file' | 'camera' | null>(null);
    const [visibleLandmarkSets, setVisibleLandmarkSets] = useState<Set<string>>(() => {
        const initial = new Set<string>();
        if (longLegLandmarks.hipCenter || longLegLandmarks.kneeCenter || longLegLandmarks.ankleCenter) initial.add('hkaLine');
        if (longLegLandmarks.femurAnatomicAxisPoint) initial.add('femurAnatomicAxis');
        if (longLegLandmarks.femoralMedial || longLegLandmarks.femoralLateral) initial.add('femoralJointLine');
        if (longLegLandmarks.tibialMedial || longLegLandmarks.tibialLateral) initial.add('tibialJointLine');
        return initial;
    });
    const [isCameraOpen, setIsCameraOpen] = useState(false);
    const [pipPosition, setPipPosition] = useState({ x: 20, y: 20 });

    const imageRef = useRef<HTMLImageElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const pipCanvasRef = useRef<HTMLCanvasElement>(null);
    const pipViewerRef = useRef<HTMLDivElement>(null);

    const draggingPointRef = useRef<string | null>(null);
    const isDraggingPipRef = useRef(false);
    const pipDragOffset = useRef({ x: 0, y: 0 });
    const prevLegSideRef = useRef(legSide);
    const localResultsRef = useRef(longLegResults);
    const justAdjustedHipRef = useRef(false);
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
    const lastResizeTimeRef = useRef(0);
    const initialPinchDistanceRef = useRef<number | null>(null);
    const initialInitialPinchZoomRef = useRef<number>(1);
    const initialPanOffsetRef = useRef({ x: 0, y: 0 });

    const zoomIn = () => setZoom(z => Math.min(z + 0.2, MAX_ZOOM));
    const zoomOut = () => setZoom(z => Math.max(z - 0.2, MIN_ZOOM));
    const resetZoom = () => { setZoom(1); setPanOffset({ x: 0, y: 0 }); };

    const viewerRef = useRef<HTMLDivElement>(null);
    const activeLandmarkRef = useRef<string | null>(null);
    const imageDimensionsRef = useRef({ width: 0, height: 0 });



    useEffect(() => {
        if (prevLegSideRef.current !== legSide) {
            setLongLegLandmarks(prev => {
                if (!prev.femoralMedial || !prev.femoralLateral || !prev.tibialMedial || !prev.tibialLateral) return prev;
                return {
                    ...prev,
                    femoralMedial: prev.femoralLateral,
                    femoralLateral: prev.femoralMedial,
                    tibialMedial: prev.tibialLateral,
                    tibialLateral: prev.tibialMedial
                };
            });
            prevLegSideRef.current = legSide;
        }
    }, [legSide, setLongLegLandmarks]);





    const resetLandmarks = useCallback((width: number, height: number) => {
        // Use natural dimensions if available from image, otherwise fallback (though we should always have image loaded by now)
        const w = imageRef.current?.naturalWidth || width;
        const h = imageRef.current?.naturalHeight || height;

        const isLeft = legSide === 'left';

        setLongLegLandmarks({
            hipCenter: { x: w * 0.5, y: h * 0.1 },
            kneeCenter: { x: w * 0.5, y: h * 0.5 },
            ankleCenter: { x: w * 0.5, y: h * 0.9 },
            femurAnatomicAxisPoint: { x: w * 0.5, y: h * 0.25 },
            // Left leg: Medial is to the left (0.45), Lateral is to the right (0.55)
            // Right leg: Medial is to the right (0.55), Lateral is to the left (0.45)
            femoralMedial: { x: isLeft ? w * 0.45 : w * 0.55, y: h * 0.55 },
            femoralLateral: { x: isLeft ? w * 0.55 : w * 0.45, y: h * 0.55 },
            tibialMedial: { x: isLeft ? w * 0.45 : w * 0.55, y: h * 0.6 },
            tibialLateral: { x: isLeft ? w * 0.55 : w * 0.45, y: h * 0.6 },
        });
    }, [setLongLegLandmarks, legSide]);

    const handleImageLoad = (src: string, name: string, method: 'file' | 'camera') => {
        setLongLegImageSrc(src);
        setFileName(name);
        setUploadMethod(method);
    };

    const validateMeasurements = (ldfa: number, mpta: number) => {
        if (ldfa < 45 || mpta < 45 || ldfa > 160 || mpta > 160) {
            return { status: 'error', msg: 'Error: Values outside physiological limits.' };
        }
        if (ldfa <= 80 || ldfa >= 100 || mpta <= 80 || mpta >= 100) {
            return { status: 'warning', msg: 'Warning: High risk anatomy detected.' };
        }
        return { status: 'success', msg: '' };
    };


    const updateCalculations = useCallback(() => {
        const { hipCenter, kneeCenter, ankleCenter, femurAnatomicAxisPoint, femoralMedial, femoralLateral, tibialMedial, tibialLateral } = longLegLandmarks;

        if (!hipCenter || !kneeCenter || !ankleCenter) return;

        let newResults = { ...localResultsRef.current };

        if (visibleLandmarkSets.has('hkaLine')) {
            const femurVec = { x: hipCenter.x - kneeCenter.x, y: hipCenter.y - kneeCenter.y };
            const tibiaVec = { x: ankleCenter.x - kneeCenter.x, y: ankleCenter.y - kneeCenter.y };
            const rawAngle = angleBetweenVectors(femurVec, tibiaVec);
            newResults.mhka = 180 - rawAngle;
        } else {
            newResults.mhka = null;
        }

        if (
            visibleLandmarkSets.has('hkaLine') &&
            visibleLandmarkSets.has('femoralJointLine') &&
            femoralMedial &&
            femoralLateral
        ) {
            // First determine true Medial and true Lateral based on screen positions and legSide
            const { medial: trueMedial, lateral: trueLateral } = resolveMedialLateral(femoralMedial, femoralLateral, kneeCenter, legSide);
            newResults.ldfa = calculateLineAngle(hipCenter, kneeCenter, trueMedial, trueLateral, true, legSide);
        } else {
            newResults.ldfa = null;
        }

        if (
            visibleLandmarkSets.has('hkaLine') &&
            visibleLandmarkSets.has('tibialJointLine') &&
            tibialMedial &&
            tibialLateral
        ) {
            const { medial: trueMedial, lateral: trueLateral } = resolveMedialLateral(tibialMedial, tibialLateral, kneeCenter, legSide);
            newResults.mpta = calculateLineAngle(ankleCenter, kneeCenter, trueMedial, trueLateral, false, legSide);
        } else {
            newResults.mpta = null;
        }

        if (newResults.ldfa !== null && newResults.mpta !== null) {
            const ahka = newResults.mpta - newResults.ldfa;
            const jlo = Number((newResults.mpta + newResults.ldfa).toFixed(1));


            let obliquity = 0;
            if (femoralMedial && femoralLateral) {
                const { medial: trueMedial, lateral: trueLateral } = resolveMedialLateral(femoralMedial, femoralLateral, kneeCenter, legSide);
                const dy = trueMedial.y - trueLateral.y;
                const dx = trueMedial.x - trueLateral.x;
                let angleDeg = Math.abs(Math.atan2(dy, dx) * (180 / Math.PI));
                if (angleDeg > 180) angleDeg = 360 - angleDeg;
                if (angleDeg > 90) angleDeg = 180 - angleDeg;
                obliquity = angleDeg;
            }

            let cpakHka = ahka;
            if (newResults.mhka !== null && Math.abs(obliquity) < 3.0) {
                cpakHka = ahka;
            }

            const cpakType = getLongLegCpakType(cpakHka, jlo);
            const jloType = classifyJloType(jlo);
            const femurType = getFemurType(newResults.ldfa);

            newResults = {
                ...newResults,
                ahka,
                jlo,
                jloType,
                femurType,
                cpak: cpakType,
                cut: getLongLegValgusCut(newResults.ldfa),
                recommendedVarusCut: getRecommendedVarusCut(newResults.mpta),
            };
        } else {
            newResults = {
                ...newResults,
                ahka: null,
                jlo: null,
                jloType: null,
                femurType: '--',
                cpak: '--',
                cut: '--',
                recommendedVarusCut: '--',
            };
        }

        if (visibleLandmarkSets.has('hkaLine') && visibleLandmarkSets.has('femurAnatomicAxis') && femurAnatomicAxisPoint) {
            const mechAxisVec = { x: hipCenter.x - kneeCenter.x, y: hipCenter.y - kneeCenter.y };
            const anatomicAxisVec = { x: femurAnatomicAxisPoint.x - kneeCenter.x, y: femurAnatomicAxisPoint.y - kneeCenter.y };
            newResults.ama = angleBetweenVectors(mechAxisVec, anatomicAxisVec);
        } else {
            newResults.ama = null;
        }

        if (JSON.stringify(newResults) !== JSON.stringify(localResultsRef.current)) {
            localResultsRef.current = newResults;
            setLongLegResults(newResults);
        }
    }, [longLegLandmarks, visibleLandmarkSets, legSide, setLongLegResults, ldfaMode]);

    useEffect(() => {
        updateCalculations();
    }, [longLegLandmarks, visibleLandmarkSets, legSide, updateCalculations, ldfaMode]);

    const draw = useCallback(() => {
        const canvas = canvasRef.current;
        const image = imageRef.current;
        if (!canvas || !image) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // Canvas is now screen-space (viewer size). clear it all.
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        if (Object.keys(longLegLandmarks).length === 0) return;

        // Prepare Transform Matrix
        ctx.save();

        // 1. Move to center of canvas
        const dpr = window.devicePixelRatio || 1;
        ctx.translate(canvas.width / (2 * dpr), canvas.height / (2 * dpr));
        // 2. Apply Pan
        ctx.translate(panOffset.x, panOffset.y);
        // 3. Apply Zoom
        ctx.scale(zoom, zoom);
        // 4. Move back by half of IMAGE size (to make 0,0 top-left of image)
        // We need the CURRENT display size of the image to know where 0,0 is relative to center.
        // The image.style.width/height are set in onLoad/resize.
        const imgW = parseFloat(image.style.width) || 0;
        const imgH = parseFloat(image.style.height) || 0;
        ctx.translate(-imgW / 2, -imgH / 2);

        // V2: Apply Scale from Natural to Display
        // Landmarks are now in NATURAL coordinates. We need to scale them to Display coordinates.
        const scaleX = image.naturalWidth ? imgW / image.naturalWidth : 1;
        const scaleY = image.naturalHeight ? imgH / image.naturalHeight : 1;

        ctx.scale(scaleX, scaleY);

        // Styling constants - radius is fixed screen-size, so we divide by zoom to keep it consistent visually?
        // OR we want them to scale with zoom?
        // User asked: "landmarks getting moving... pixelated". 
        // Usually handles should remain constant SCREEN size for usability, 
        // but lines should scale with image? 
        // If lines scale with image, they get thick. User said "pixelated in zoom".
        // Let's keep line width constant in SCREEN pixels (anti-pixelation).

        // We also divide by scaleX to counter the natural->display scaling we just applied
        const scaledWidth = BASE_LINE_WIDTH / (zoom * scaleX);
        const scaledRadius = BASE_HANDLE_RADIUS / (zoom * scaleX);
        const scaledFontSize = 16 / (zoom * scaleX); // Keep text readable

        ctx.font = `bold ${scaledFontSize}px Roboto, sans-serif`;

        const { hipCenter, kneeCenter, ankleCenter, femurAnatomicAxisPoint, femoralMedial, femoralLateral, tibialMedial, tibialLateral } = longLegLandmarks;

        if (visibleLandmarkSets.has('hkaLine')) {
            if (hipCenter && kneeCenter) {
                ctx.strokeStyle = LANDMARK_COLORS.hkaLine;
                ctx.lineWidth = scaledWidth;
                ctx.beginPath(); ctx.moveTo(hipCenter.x, hipCenter.y); ctx.lineTo(kneeCenter.x, kneeCenter.y); ctx.stroke();
            }
            if (kneeCenter && ankleCenter) {
                ctx.strokeStyle = LANDMARK_COLORS.hkaLine;
                ctx.lineWidth = scaledWidth;
                ctx.beginPath(); ctx.moveTo(kneeCenter.x, kneeCenter.y); ctx.lineTo(ankleCenter.x, ankleCenter.y); ctx.stroke();
            }
            ctx.fillStyle = LANDMARK_COLORS.hkaLine;
            [hipCenter, kneeCenter, ankleCenter].forEach(p => {
                if (p) { ctx.beginPath(); ctx.arc(p.x, p.y, scaledRadius, 0, Math.PI * 2); ctx.fill(); }
            });
        }

        if (visibleLandmarkSets.has('femurAnatomicAxis')) {
            if (femurAnatomicAxisPoint && kneeCenter) {
                ctx.strokeStyle = LANDMARK_COLORS.femurAnatomicAxis;
                ctx.lineWidth = scaledWidth;
                ctx.beginPath(); ctx.moveTo(femurAnatomicAxisPoint.x, femurAnatomicAxisPoint.y); ctx.lineTo(kneeCenter.x, kneeCenter.y); ctx.stroke();
            }
            if (femurAnatomicAxisPoint) {
                ctx.fillStyle = LANDMARK_COLORS.femurAnatomicAxis;
                ctx.beginPath(); ctx.arc(femurAnatomicAxisPoint.x, femurAnatomicAxisPoint.y, scaledRadius, 0, Math.PI * 2); ctx.fill();
            }
        }

        if (visibleLandmarkSets.has('femoralJointLine')) {
            if (femoralMedial && femoralLateral) {
                ctx.strokeStyle = LANDMARK_COLORS.femoralJointLine;
                ctx.lineWidth = scaledWidth;
                ctx.beginPath(); ctx.moveTo(femoralMedial.x, femoralMedial.y); ctx.lineTo(femoralLateral.x, femoralLateral.y); ctx.stroke();
            }
            ctx.fillStyle = LANDMARK_COLORS.femoralJointLine;
            [femoralMedial, femoralLateral].forEach(p => {
                if (p) { ctx.beginPath(); ctx.arc(p.x, p.y, scaledRadius, 0, Math.PI * 2); ctx.fill(); }
            });
            if (femoralMedial && femoralLateral && kneeCenter) {
                const { medial, lateral } = resolveMedialLateral(
                    femoralMedial,
                    femoralLateral,
                    kneeCenter,
                    legSide
                );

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
                ctx.font = `bold ${scaledFontSize}px Roboto, sans-serif`;
                ctx.fillText('M', medial.x + mOffsetX, medial.y + 6 / (zoom * scaleX));
                ctx.fillText('L', lateral.x + lOffsetX, lateral.y + 6 / (zoom * scaleX));
            }
        }

        if (visibleLandmarkSets.has('tibialJointLine')) {
            if (tibialMedial && tibialLateral) {
                ctx.strokeStyle = LANDMARK_COLORS.tibialJointLine;
                ctx.lineWidth = scaledWidth;
                ctx.beginPath(); ctx.moveTo(tibialMedial.x, tibialMedial.y); ctx.lineTo(tibialLateral.x, tibialLateral.y); ctx.stroke();
            }
            ctx.fillStyle = LANDMARK_COLORS.tibialJointLine;
            [tibialMedial, tibialLateral].forEach(p => {
                if (p) { ctx.beginPath(); ctx.arc(p.x, p.y, scaledRadius, 0, Math.PI * 2); ctx.fill(); }
            });
            if (tibialMedial && tibialLateral && kneeCenter) {
                const { medial, lateral } = resolveMedialLateral(
                    tibialMedial,
                    tibialLateral,
                    kneeCenter,
                    legSide
                );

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
                ctx.font = `bold ${scaledFontSize}px Roboto, sans-serif`;
                ctx.fillText('M', medial.x + mOffsetX, medial.y + 6 / (zoom * scaleX));
                ctx.fillText('L', lateral.x + lOffsetX, lateral.y + 6 / (zoom * scaleX));
            }
        }

        ctx.restore();

    }, [longLegLandmarks, visibleLandmarkSets, legSide, ldfaMode, zoom, panOffset]);

    const captureCanvasState = useCallback(() => {
        const image = imageRef.current;
        const canvas = canvasRef.current;
        if (!image?.src || !canvas) return;
        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = canvas.width; tempCanvas.height = canvas.height;
        const tempCtx = tempCanvas.getContext('2d');
        if (tempCtx) {
            tempCtx.drawImage(image, 0, 0, tempCanvas.width, tempCanvas.height);
            tempCtx.drawImage(canvas, 0, 0, tempCanvas.width, tempCanvas.height);
            setLongLegCanvasDataUrl(tempCanvas.toDataURL('image/png'));
        }
    }, [setLongLegCanvasDataUrl]);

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

            // Resize canvas to full viewer size (Screen Space)
            const dpr = window.devicePixelRatio || 1;
            const rect = viewer.getBoundingClientRect();

            // Set display size (css)
            canvas.style.width = `${rect.width}px`;
            canvas.style.height = `${rect.height}px`;

            // Set actual memory size (scaled for DPI)
            canvas.width = rect.width * dpr;
            canvas.height = rect.height * dpr;

            // Normalize coordinate system so (0,0) is top-left of canvas in logical pixels
            const ctx = canvas.getContext('2d');
            if (ctx) ctx.scale(dpr, dpr);

            // Re-calculate image fitting to update visual
            const availableWidth = viewer.clientWidth - 32;
            const availableHeight = viewer.clientHeight - 32;
            const aspect = image.naturalWidth / image.naturalHeight;

            let displayWidth = availableHeight * aspect;
            let displayHeight = availableHeight;
            if (displayWidth > availableWidth) {
                displayWidth = availableWidth;
                displayHeight = displayWidth / aspect;
            }

            const oldW = parseFloat(image.style.width) || image.width;

            // Update image display size (used by draw for coordinate mapping)
            // Update image display size (used by draw for coordinate mapping)
            image.style.width = `${displayWidth}px`;
            image.style.height = `${displayHeight}px`;

            // Store for reset
            imageDimensionsRef.current = { width: displayWidth, height: displayHeight };

            // NO LANDMARK SCALING HERE - Landmarks are now in Natural Coordinates!
            // We just let the draw function handle the mapping based on the new display size.

            requestAnimationFrame(draw);
        };

        window.addEventListener('resize', handleResize);
        handleResize(); // Initial call

        return () => { window.removeEventListener('resize', handleResize); };
    }, [draw]);

    const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        if (e.target.files && e.target.files[0]) {
            const file = e.target.files[0];
            const reader = new FileReader();
            reader.onload = (event) => { if (event.target?.result) { handleImageLoad(event.target.result as string, file.name, 'file'); } };
            reader.readAsDataURL(file);
        }
    };

    const toggleLandmarkSet = (setName: string) => {
        const newSets = new Set(visibleLandmarkSets);
        if (newSets.has(setName)) {
            newSets.delete(setName);
            activeLandmarkRef.current = null;
        }
        else {
            newSets.add(setName);
            activeLandmarkRef.current = setName === 'hkaLine' ? 'hipCenter' : setName === 'femurAnatomicAxis' ? 'femurAnatomicAxisPoint' : null;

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

    const handleResetAll = () => {
        // Use natural
        if (imageRef.current) {
            resetLandmarks(imageRef.current.naturalWidth, imageRef.current.naturalHeight);
        } else if (imageDimensionsRef.current.width > 0) {
            resetLandmarks(imageDimensionsRef.current.width, imageDimensionsRef.current.height);
        } else if (canvasRef.current) {
            // Fallback (unlikely)
            resetLandmarks(canvasRef.current.width / (window.devicePixelRatio || 1), canvasRef.current.height / (window.devicePixelRatio || 1));
        }
        setVisibleLandmarkSets(new Set());
        setLongLegResults({ ldfa: null, mpta: null, ahka: null, mhka: null, jlo: null, jloType: '--', femurType: '--', cpak: '--', cut: '--', recommendedVarusCut: '--', ama: null });
        setFemurBoundary(null); setTibiaBoundary(null);
        setLongLegCanvasDataUrl(null);
        setFemoralCutSim(null);
        setTibialCutSim(null);
        setAppliedFemoralCutSim(null);
        setAppliedTibialCutSim(null);
    };

    const getStableCoordinates = useCallback((clientX: number, clientY: number) => {
        const viewer = viewerRef.current;
        const image = imageRef.current;
        if (!viewer || !image) return { x: 0, y: 0 };

        const currentZoom = zoomRef.current;
        const currentPan = panOffsetRef.current;

        const viewerRect = viewer.getBoundingClientRect();

        // 1. Client CS -> Viewer CS (offset from center)
        const viewerCenterX = viewerRect.left + viewerRect.width / 2;
        const viewerCenterY = viewerRect.top + viewerRect.height / 2;

        const dx = clientX - viewerCenterX;
        const dy = clientY - viewerCenterY;

        // 2. Remove Pan & Zoom
        const unzoomedX = (dx - currentPan.x) / currentZoom;
        const unzoomedY = (dy - currentPan.y) / currentZoom;

        // 3. To Image Display CS
        const imgW = parseFloat(image.style.width) || 0;
        const imgH = parseFloat(image.style.height) || 0;

        const imageDisplayNameX = unzoomedX + imgW / 2;
        const imageDisplayNameY = unzoomedY + imgH / 2;

        // 4. To Natural CS
        const scaleX = image.naturalWidth ? imgW / image.naturalWidth : 1;
        const scaleY = image.naturalHeight ? imgH / image.naturalHeight : 1;

        const naturalX = imageDisplayNameX / scaleX;
        const naturalY = imageDisplayNameY / scaleY;

        return { x: naturalX, y: naturalY };
    }, []);

    const handleViewerTap = (e: React.MouseEvent<HTMLDivElement> | React.TouchEvent<HTMLDivElement>) => {
        if (!viewerRef.current || !activeLandmarkRef.current) return;
        e.preventDefault();
        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
        const { x, y } = getStableCoordinates(clientX, clientY);
        setLongLegLandmarks(prev => ({ ...prev, [activeLandmarkRef.current!]: { x, y } }));
    };

    const updatePip = useCallback((overridePos?: Point) => {
        const key = draggingPointRef.current; const image = imageRef.current; const canvas = canvasRef.current; const pipCanvas = pipCanvasRef.current;
        const pos = overridePos || (key ? longLegLandmarks[key] : null);
        if (!pos || !image || !canvas || !pipCanvas) return;
        const pipCtx = pipCanvas.getContext('2d'); if (!pipCtx) return;
        const zoomLevel = 2.5; const sourceSize = pipCanvas.width / zoomLevel;
        pipCtx.fillStyle = 'black'; pipCtx.fillRect(0, 0, pipCanvas.width, pipCanvas.height);
        // Note: pos is in natural coordinates now, so we can use it directly with drawImage on the NATURAL image!
        pipCtx.drawImage(image, pos.x - (sourceSize / 2), pos.y - (sourceSize / 2), sourceSize, sourceSize, 0, 0, pipCanvas.width, pipCanvas.height);
        pipCtx.strokeStyle = '#fdd835'; pipCtx.lineWidth = 1; pipCtx.beginPath();
        pipCtx.moveTo(pipCanvas.width / 2, 0); pipCtx.lineTo(pipCanvas.width / 2, pipCanvas.height);
        pipCtx.moveTo(0, pipCanvas.height / 2); pipCtx.lineTo(pipCanvas.width, pipCanvas.height / 2);
        pipCtx.stroke();
    }, [longLegLandmarks]);

    const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
        const pos = getStableCoordinates(e.clientX, e.clientY);

        // Calculate hit radius in Natural Coordinates
        // Screen radius ~30px -> Natural radius
        // hitRadiusNatural = hitRadiusScreen / (zoom * scaleX)
        const image = imageRef.current;
        const imgW = parseFloat(image?.style.width || "0");
        const scaleX = (image?.naturalWidth && imgW) ? imgW / image.naturalWidth : 1;

        const scaledHitRadius = (BASE_HANDLE_RADIUS + 24) / (zoom * scaleX);
        const hitRadiusSq = scaledHitRadius ** 2;

        let minDistSq = hitRadiusSq;
        let closestKey: string | null = null;
        for (const key in longLegLandmarks) {
            if (!longLegLandmarks[key]) continue;
            const parentSet = landmarkToSetMap[key];
            if (!parentSet || !visibleLandmarkSets.has(parentSet)) continue;
            const distSq = (longLegLandmarks[key].x - pos.x) ** 2 + (longLegLandmarks[key].y - pos.y) ** 2;
            if (distSq < minDistSq) { minDistSq = distSq; closestKey = key; }
        }

        if (closestKey) {
            draggingPointRef.current = closestKey;
        } else {
            if (zoom > 1) {
                isPanningRef.current = true;
                panStartRef.current = { x: e.clientX - panOffset.x, y: e.clientY - panOffset.y };
            }
        }
    };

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
        setLongLegLandmarks(prev => ({ ...prev, [draggingPointRef.current!]: pos }));
        updatePip(pos);
    }, [setLongLegLandmarks, updatePip, getStableCoordinates]);

    const handleMouseUp = useCallback(() => {
        draggingPointRef.current = null;
        isPanningRef.current = false;
        // removed captureCanvasState
    }, []);

    const handlePipStart = (e: React.MouseEvent | React.TouchEvent) => {
        isDraggingPipRef.current = true;
        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
        const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
        pipDragOffset.current = { x: clientX - rect.left, y: clientY - rect.top };
    };

    const handlePipMove = useCallback((e: MouseEvent | TouchEvent) => {
        if (!isDraggingPipRef.current) return;
        const clientX = 'touches' in e ? e.touches[0].clientX : e.clientX;
        const clientY = 'touches' in e ? e.touches[0].clientY : e.clientY;
        const viewer = pipViewerRef.current?.parentElement; if (!viewer) return;
        const viewerRect = viewer.getBoundingClientRect();
        const pipSize = 160;
        let newX = clientX - viewerRect.left - pipDragOffset.current.x; let newY = clientY - viewerRect.top - pipDragOffset.current.y;
        newX = Math.max(20, Math.min(newX, viewerRect.width - pipSize - 20)); newY = Math.max(20, Math.min(newY, viewerRect.height - pipSize - 20));
        setPipPosition({ x: newX, y: newY });
    }, []);

    const handlePipEnd = useCallback(() => { isDraggingPipRef.current = false; }, []);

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

        const touch = e.touches[0]; if (!touch) return;
        const pos = getStableCoordinates(touch.clientX, touch.clientY);

        // Calculate hit radius in Natural Coordinates
        const image = imageRef.current;
        const imgW = parseFloat(image?.style.width || "0");
        const scaleX = (image?.naturalWidth && imgW) ? imgW / image.naturalWidth : 1;

        const scaledHitRadius = (BASE_HANDLE_RADIUS + 24) / (zoom * scaleX);
        const hitRadiusSq = scaledHitRadius ** 2;

        let minDistSq = hitRadiusSq;
        let closestKey: string | null = null;
        for (const key in longLegLandmarks) {
            if (!longLegLandmarks[key]) continue;
            const parentSet = landmarkToSetMap[key];
            if (!parentSet || !visibleLandmarkSets.has(parentSet)) continue;
            const distSq = (longLegLandmarks[key].x - pos.x) ** 2 + (longLegLandmarks[key].y - pos.y) ** 2;
            if (distSq < minDistSq) { minDistSq = distSq; closestKey = key; }
        }

        if (closestKey) {
            draggingPointRef.current = closestKey;
        } else {
            // Start Pan if not hitting landmark
            if (zoom > 1) {
                isPanningRef.current = true;
                panStartRef.current = { x: touch.clientX - panOffset.x, y: touch.clientY - panOffset.y };
            }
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

            // Two-finger pan
            const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
            const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;

            // Adjust pan to keep center stable relative to pinch?
            // Simple pan for now:
            if (isPanningRef.current) {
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
        const pos = getStableCoordinates(touch.clientX, touch.clientY);
        setLongLegLandmarks(prev => ({ ...prev, [draggingPointRef.current!]: pos }));
        updatePip(pos);
    }, [setLongLegLandmarks, updatePip, getStableCoordinates]);

    const handleTouchEnd = useCallback(() => {
        draggingPointRef.current = null;
        initialPinchDistanceRef.current = null;
        isPanningRef.current = false;
        // removed captureCanvasState
    }, []);

    useEffect(() => {
        window.addEventListener('mousemove', handleMouseMove); window.addEventListener('mouseup', handleMouseUp);
        window.addEventListener('mousemove', handlePipMove); window.addEventListener('mouseup', handlePipEnd);
        window.addEventListener('touchmove', handlePipMove, { passive: false }); window.addEventListener('touchend', handlePipEnd); window.addEventListener('touchcancel', handlePipEnd);
        window.addEventListener('touchmove', handleTouchMove, { passive: false }); window.addEventListener('touchend', handleTouchEnd); window.addEventListener('touchcancel', handleTouchEnd);
        return () => {
            window.removeEventListener('mousemove', handleMouseMove); window.removeEventListener('mouseup', handleMouseUp);
            window.removeEventListener('mousemove', handlePipMove); window.removeEventListener('mouseup', handlePipEnd);
            window.removeEventListener('touchmove', handlePipMove); window.removeEventListener('touchend', handlePipEnd); window.removeEventListener('touchcancel', handlePipEnd);
            window.removeEventListener('touchmove', handleTouchMove); window.removeEventListener('touchend', handleTouchEnd); window.removeEventListener('touchcancel', handleTouchEnd);
        };
    }, [handleMouseMove, handleMouseUp, handlePipMove, handlePipEnd, handleTouchMove, handleTouchEnd]);

    const landmarkButtons = [
        { key: 'hkaLine', text: 'HKA Line' },
        { key: 'femurAnatomicAxis', text: 'Femur Anatomic Axis' },
        { key: 'femoralJointLine', text: 'Femoral Articulating Line' },
        { key: 'tibialJointLine', text: 'Tibial Articulating Line' },
    ];


    const captureFullResSnapshot = useCallback(() => {
        const image = imageRef.current;
        if (!image) return;

        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // 1. Draw Image
        ctx.drawImage(image, 0, 0);

        // 2. Draw Landmarks (Natural Coordinates)
        const refScale = Math.max(1, canvas.width / 1000);
        const lineWidth = BASE_LINE_WIDTH * refScale;
        const radius = BASE_HANDLE_RADIUS * refScale;
        const fontSize = Math.max(24, 16 * refScale);

        ctx.font = `bold ${fontSize}px Roboto, sans-serif`;

        const { hipCenter, kneeCenter, ankleCenter, femurAnatomicAxisPoint, femoralMedial, femoralLateral, tibialMedial, tibialLateral } = longLegLandmarks;

        if (visibleLandmarkSets.has('hkaLine')) {
            if (hipCenter && kneeCenter) {
                ctx.strokeStyle = LANDMARK_COLORS.hkaLine; ctx.lineWidth = lineWidth;
                ctx.beginPath(); ctx.moveTo(hipCenter.x, hipCenter.y); ctx.lineTo(kneeCenter.x, kneeCenter.y); ctx.stroke();
            }
            if (kneeCenter && ankleCenter) {
                ctx.strokeStyle = LANDMARK_COLORS.hkaLine; ctx.lineWidth = lineWidth;
                ctx.beginPath(); ctx.moveTo(kneeCenter.x, kneeCenter.y); ctx.lineTo(ankleCenter.x, ankleCenter.y); ctx.stroke();
            }
            ctx.fillStyle = LANDMARK_COLORS.hkaLine;
            [hipCenter, kneeCenter, ankleCenter].forEach(p => {
                if (p) { ctx.beginPath(); ctx.arc(p.x, p.y, radius, 0, Math.PI * 2); ctx.fill(); }
            });
        }

        if (visibleLandmarkSets.has('femurAnatomicAxis')) {
            if (femurAnatomicAxisPoint && kneeCenter) {
                ctx.strokeStyle = LANDMARK_COLORS.femurAnatomicAxis; ctx.lineWidth = lineWidth;
                ctx.beginPath(); ctx.moveTo(femurAnatomicAxisPoint.x, femurAnatomicAxisPoint.y); ctx.lineTo(kneeCenter.x, kneeCenter.y); ctx.stroke();
            }
            if (femurAnatomicAxisPoint) {
                ctx.fillStyle = LANDMARK_COLORS.femurAnatomicAxis;
                ctx.beginPath(); ctx.arc(femurAnatomicAxisPoint.x, femurAnatomicAxisPoint.y, radius, 0, Math.PI * 2); ctx.fill();
            }
        }

        if (visibleLandmarkSets.has('femoralJointLine')) {
            if (femoralMedial && femoralLateral) {
                ctx.strokeStyle = LANDMARK_COLORS.femoralJointLine; ctx.lineWidth = lineWidth;
                ctx.beginPath(); ctx.moveTo(femoralMedial.x, femoralMedial.y); ctx.lineTo(femoralLateral.x, femoralLateral.y); ctx.stroke();
            }
            ctx.fillStyle = LANDMARK_COLORS.femoralJointLine;
            [femoralMedial, femoralLateral].forEach(p => { if (p) { ctx.beginPath(); ctx.arc(p.x, p.y, radius, 0, Math.PI * 2); ctx.fill(); } });

            if (femoralMedial && femoralLateral && kneeCenter) {
                const { medial, lateral } = resolveMedialLateral(femoralMedial, femoralLateral, kneeCenter, legSide);
                const baseOffset = 15 * refScale;
                const mOffsetX = medial.x <= lateral.x ? -baseOffset * 2 : baseOffset;
                const lOffsetX = lateral.x <= medial.x ? -baseOffset * 2 : baseOffset;
                const boxWidth = 20 * refScale; const boxHeight = 22 * refScale;

                ctx.fillStyle = 'rgba(29, 29, 31, 0.85)';
                ctx.fillRect(medial.x + mOffsetX - (4 * refScale), medial.y - (10 * refScale), boxWidth, boxHeight);
                ctx.fillRect(lateral.x + lOffsetX - (4 * refScale), lateral.y - (10 * refScale), boxWidth, boxHeight);

                ctx.fillStyle = '#ffffff';
                ctx.fillText('M', medial.x + mOffsetX, medial.y + (6 * refScale));
                ctx.fillText('L', lateral.x + lOffsetX, lateral.y + (6 * refScale));
            }
        }

        if (visibleLandmarkSets.has('tibialJointLine')) {
            if (tibialMedial && tibialLateral) {
                ctx.strokeStyle = LANDMARK_COLORS.tibialJointLine; ctx.lineWidth = lineWidth;
                ctx.beginPath(); ctx.moveTo(tibialMedial.x, tibialMedial.y); ctx.lineTo(tibialLateral.x, tibialLateral.y); ctx.stroke();
            }
            ctx.fillStyle = LANDMARK_COLORS.tibialJointLine;
            [tibialMedial, tibialLateral].forEach(p => { if (p) { ctx.beginPath(); ctx.arc(p.x, p.y, radius, 0, Math.PI * 2); ctx.fill(); } });
            if (tibialMedial && tibialLateral && kneeCenter) {
                const { medial, lateral } = resolveMedialLateral(tibialMedial, tibialLateral, kneeCenter, legSide);
                const baseOffset = 15 * refScale;
                const mOffsetX = medial.x <= lateral.x ? -baseOffset * 2 : baseOffset;
                const lOffsetX = lateral.x <= medial.x ? -baseOffset * 2 : baseOffset;
                const boxWidth = 20 * refScale; const boxHeight = 22 * refScale;

                ctx.fillStyle = 'rgba(29, 29, 31, 0.85)';
                ctx.fillRect(medial.x + mOffsetX - (4 * refScale), medial.y - (10 * refScale), boxWidth, boxHeight);
                ctx.fillRect(lateral.x + lOffsetX - (4 * refScale), lateral.y - (10 * refScale), boxWidth, boxHeight);

                ctx.fillStyle = '#ffffff';
                ctx.fillText('M', medial.x + mOffsetX, medial.y + (6 * refScale));
                ctx.fillText('L', lateral.x + lOffsetX, lateral.y + (6 * refScale));
            }
        }

        setLongLegCanvasDataUrl(canvas.toDataURL('image/png'));
    }, [longLegLandmarks, visibleLandmarkSets, legSide, ldfaMode, setLongLegCanvasDataUrl]);

    // Auto-capture snapshot when landmarks or visibility changes, and upon unmount
    useEffect(() => {
        const timer = setTimeout(() => {
            if (imageRef.current && imageRef.current.complete && imageRef.current.naturalWidth > 0) {
                captureFullResSnapshot();
            }
        }, 300);
        return () => clearTimeout(timer);
    }, [captureFullResSnapshot]);

    useEffect(() => {
        return () => {
            if (imageRef.current && imageRef.current.complete && imageRef.current.naturalWidth > 0) {
                captureFullResSnapshot();
            }
        };
    }, [captureFullResSnapshot]);

    if (kneeType === 'valgus') {
        return (
            <div className="flex flex-col h-full items-center justify-center">
                <h2 className="text-3xl font-bold mb-8 text-center uppercase">Long leg film Planner for VALGUS KNEE</h2>
                <div className="gemini-dark-card p-12 rounded-lg text-center">
                    <p className="text-3xl text-yellow-400">Updates Coming Soon</p>
                    <p className="text-xl text-gray-300 mt-4">This planner is currently under development. Please check back later.</p>
                </div>
            </div>
        );
    }

    return (
        <div className="relative flex flex-col h-full gap-4 overflow-y-auto md:overflow-hidden bg-gradient-to-br from-[#1E1E1E] to-[#121212]">
            {/* Cinematic Lighting */}
            <div className="fixed top-[-30%] left-1/2 transform -translate-x-1/2 w-[80vw] h-[80vw] bg-cyan-900/5 rounded-full blur-[150px] pointer-events-none" />
            <div className="fixed top-[-10%] left-1/2 transform -translate-x-1/2 w-[40vw] h-[40vw] bg-white/3 rounded-full blur-[100px] pointer-events-none" />

            {isCameraOpen && (
                <CameraModal isOpen={isCameraOpen} onClose={() => setIsCameraOpen(false)} onCapture={(dataUrl) => handleImageLoad(dataUrl, 'Live Photo.png', 'camera')} />
            )}

            {/* Header */}
            <div className="flex items-center justify-between px-2 pt-2 relative z-10">
                <h2 className="text-3xl font-bold text-[#E0E0E0] tracking-tight uppercase">PRE - OP Long leg Functional alignment</h2>
                <div className="flex items-center gap-2 text-sm text-gray-500">
                    <span className="w-2 h-2 rounded-full bg-[#6D282C] animate-pulse" />
                    <span>Active Workspace</span>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-[70fr_30fr] gap-2 flex-grow min-h-0 px-2 relative z-10 pb-4">
                {/* LEFT: X-Ray Canvas (75%) */}
                <div className="relative bg-[#0a0a0a] border border-[#333333] rounded-lg overflow-hidden h-[34.375rem] md:h-full flex items-center justify-center">
                    <div className="absolute inset-0 bg-noise opacity-[0.02] pointer-events-none" />
                    {zoom > 1 && (<div className="absolute top-4 left-1/2 -translate-x-1/2 z-30 bg-yellow-500/90 text-black px-4 py-1 rounded-full font-bold shadow-lg">Drag to pan • Zoom: {(zoom * 100).toFixed(0)}%</div>)}
                    <div className="absolute top-3 right-3 z-20 flex flex-col gap-2">
                        <button onClick={zoomIn} className="bg-black/70 px-3 py-1 rounded"> ＋ </button>
                        <button onClick={zoomOut} className="bg-black/70 px-3 py-1 rounded"> － </button>
                        <button onClick={resetZoom} className="bg-black/70 px-2 py-1 rounded text-xs">Reset</button>
                    </div>
                    {!longLegImageSrc ? (
                        <div className="text-center text-gray-400 cursor-pointer p-10 border-2 border-dashed border-gray-600 rounded-lg hover:bg-white/5 transition" onClick={() => document.getElementById('xray-upload')?.click()}>
                            <p className="text-xl font-bold">Upload an X-ray to begin</p>
                            <p className="text-sm mt-2 opacity-70">Tap here or use the controls on the right</p>
                        </div>
                    ) : !isDisplayableImage(longLegImageSrc) ? (
                        <div className="text-center p-10 border-2 border-dashed border-yellow-700/50 rounded-lg bg-yellow-900/10">
                            <p className="text-xl font-bold text-yellow-500">X-ray unavailable offline</p>
                            <p className="text-sm mt-2 text-yellow-600/70">Reconnect to the internet and reopen this plan to view</p>
                        </div>
                    ) : (
                        <div className="relative w-full h-full flex items-center justify-center">
                            {(longLegResults.ldfa != null || longLegResults.mpta != null || longLegResults.mhka != null) && (
                                <div className="absolute right-3 top-1/2 -translate-y-1/2 z-20 flex flex-col gap-2 pointer-events-none">
                                    <div className="flex flex-col gap-1.5">
                                        {longLegResults.ldfa != null && (
                                            <div className="bg-[#1a2a4a]/90 border border-[#3b6eb5] px-3 py-1.5 rounded text-white font-bold text-sm">
                                                LDFA: {longLegResults.ldfa.toFixed(1)}°
                                            </div>
                                        )}
                                        {longLegResults.mpta != null && (
                                            <div className="bg-[#1a2a4a]/90 border border-[#3b6eb5] px-3 py-1.5 rounded text-white font-bold text-sm">
                                                MPTA: {longLegResults.mpta.toFixed(1)}°
                                            </div>
                                        )}
                                        {longLegResults.mhka != null && (
                                            <div className="bg-[#1a2a4a]/90 border border-[#3b6eb5] px-3 py-1.5 rounded text-white font-bold text-sm">
                                                mHKA: {longLegResults.mhka.toFixed(1)}°
                                            </div>
                                        )}
                                    </div>
                                    <div className="h-10"></div>
                                    <div className="flex flex-col gap-1.5">
                                        {longLegResults.ahka != null && (
                                            <div className="bg-[#3a3010]/90 border border-[#b5942b] px-3 py-1.5 rounded text-white font-bold text-sm">
                                                aHKA: {longLegResults.ahka.toFixed(1)}°
                                            </div>
                                        )}
                                        {longLegResults.jlo != null && (
                                            <div className="bg-[#3a3010]/90 border border-[#b5942b] px-3 py-1.5 rounded text-white font-bold text-sm">
                                                JLO: {longLegResults.jlo.toFixed(1)}°
                                            </div>
                                        )}
                                        {longLegResults.ama != null && (
                                            <div className="bg-[#3a3010]/90 border border-[#b5942b] px-3 py-1.5 rounded text-white font-bold text-sm">
                                                VCA: {longLegResults.ama.toFixed(1)}°
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}
                            <div ref={viewerRef} className="relative w-full h-full overflow-hidden touch-none flex items-center justify-center bg-black">
                                <div
                                    style={{
                                        transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${zoom})`,
                                        transformOrigin: 'center center',
                                        transition: isPanningRef.current || draggingPointRef.current ? 'none' : 'transform 0.1s ease-out'
                                    }}
                                    className="relative flex items-center justify-center"
                                >
                                    <img
                                        ref={imageRef}
                                        src={longLegImageSrc}
                                        alt="X-ray"
                                        className="block mix-blend-screen max-w-none"
                                        style={{ pointerEvents: 'none', userSelect: 'none' }}
                                        onLoad={() => {
                                            const image = imageRef.current;
                                            if (!image) return;

                                            // 1. Calculate how to fit image in viewer (screen space)
                                            const viewer = viewerRef.current;
                                            if (!viewer) return;

                                            const availableWidth = viewer.clientWidth - 32; // - padding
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

                                            // 2. Initialize / Scale landmarks if needed
                                            // Store dimensions
                                            imageDimensionsRef.current = { width: displayWidth, height: displayHeight };

                                            // Simple initialization if empty
                                            if (Object.keys(longLegLandmarks).length === 0) {
                                                const isLeft = legSide === 'left';
                                                resetLandmarks(displayWidth, displayHeight);
                                            }

                                            // Trigger draw
                                            requestAnimationFrame(draw);
                                            setTimeout(() => {
                                                if (imageRef.current && imageRef.current.complete && imageRef.current.naturalWidth > 0) {
                                                    captureFullResSnapshot();
                                                }
                                            }, 50);
                                        }}
                                    />
                                </div>
                                <canvas
                                    ref={canvasRef}
                                    onMouseDown={handleMouseDown}
                                    onTouchStart={handleTouchStart}
                                    className="absolute inset-0 w-full h-full cursor-crosshair touch-none"
                                    style={{ pointerEvents: 'auto' }}
                                />

                                {/* PIP Viewer */}
                                <div ref={pipViewerRef}
                                    onMouseDown={handlePipStart}
                                    onTouchStart={handlePipStart}
                                    className="absolute w-44 h-44 rounded-full border-4 border-cyan-400 bg-black shadow-[0_0_30px_rgba(34,211,238,0.3)] cursor-grab touch-none z-50"
                                    style={{ top: pipPosition.y, left: pipPosition.x, willChange: 'top, left', transition: 'none' }}>
                                    <canvas ref={pipCanvasRef} width={176} height={176} className="rounded-full" />
                                    <div className="absolute inset-0 rounded-full border-2 border-cyan-400/30 pointer-events-none" />
                                </div>
                            </div>
                        </div>
                    )}
                </div>
                {/* RIGHT: Control & Instrument Panel (25%) */}
                <div className="relative bg-[#1a1a1a] border border-[#333333] rounded-lg p-2 flex flex-col gap-2 overflow-y-auto h-full">
                    <div className="absolute inset-0 bg-noise opacity-[0.02] pointer-events-none rounded-lg" />

                    {/* Upload Section */}
                    <section className="relative z-10">
                        <h3 className="text-sm font-semibold mb-2 text-gray-400 uppercase tracking-wider">Upload X-ray</h3>
                        <div className="grid grid-cols-2 gap-2">
                            <label htmlFor="xray-upload" className="cursor-pointer text-center py-3 rounded-lg bg-[#252525] border border-[#333333] hover:bg-[#333333] hover:border-[#6D282C] transition-all text-sm font-medium text-gray-300">
                                <span>📁 File</span>
                            </label>
                            <input id="xray-upload" type="file" accept="image/*" className="hidden" onChange={handleFileUpload} />
                            <button onClick={() => setIsCameraOpen(true)} className="py-3 rounded-lg bg-[#252525] border border-[#333333] hover:bg-[#333333] hover:border-[#6D282C] transition-all text-sm font-medium text-gray-300">
                                📷 Camera
                            </button>
                        </div>
                        <p className="text-xs text-gray-500 mt-2 truncate">{fileName}</p>
                    </section>



                    {/* Landmark Stepper Cards */}
                    <section className="relative z-10">
                        <div className="flex justify-between items-center mb-3">
                            <h3 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">Workflow Steps</h3>
                        </div>
                        <div className="flex flex-col gap-2 mb-3">
                            {landmarkButtons
                                .map((btn, idx) => {
                                    const active = visibleLandmarkSets.has(btn.key);
                                    const btnColor = LANDMARK_COLORS[btn.key as keyof typeof LANDMARK_COLORS];
                                    return (
                                        <button
                                            key={btn.key}
                                            onClick={() => toggleLandmarkSet(btn.key as any)}
                                            className={`group relative w-full py-3 px-4 text-sm font-semibold rounded-lg border transition-all text-left flex items-center gap-3
                                            ${active
                                                    ? 'bg-[#1a1a1a] border-[#333] text-white shadow-lg'
                                                    : 'bg-[#252525] border-[#333333] hover:bg-[#333333] hover:border-[#6D282C]/50 text-gray-300'}`}>
                                            <span
                                                className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold border-2 transition-all`}
                                                style={{
                                                    backgroundColor: active ? btnColor : 'transparent',
                                                    borderColor: btnColor,
                                                    color: active ? '#fff' : btnColor
                                                }}
                                            >
                                                {active ? '✓' : idx + 1}
                                            </span>
                                            <span>{btn.text}</span>
                                            {active && (
                                                <div
                                                    className="absolute right-3 w-2 h-2 rounded-full animate-pulse"
                                                    style={{ backgroundColor: btnColor }}
                                                />
                                            )}
                                        </button>
                                    );
                                })}
                        </div>
                        <button onClick={handleResetAll} className="w-full py-2.5 text-sm font-bold rounded-lg bg-[#252525] border border-[#333333] hover:bg-[#333333] text-gray-400 hover:text-white transition-all">
                            Reset All
                        </button>
                    </section>

                    {/* Picture Guide Panel */}
                    {(() => {
                        const activeGuideKey = visibleLandmarkSets.size > 0
                            ? [...visibleLandmarkSets].pop() || null
                            : null;

                        return (
                            <section className="relative z-10 bg-[#252525]/50 p-2.5 rounded-lg border border-[#333333] flex flex-col shrink-0">
                                <div className="flex items-center gap-2 pb-1.5 mb-2 border-b border-[#333333]/60 shrink-0">
                                    <span className="w-1 h-4 bg-cyan-400 rounded-full" />
                                    <h4 className="text-xs font-bold text-cyan-400 uppercase tracking-wider">Landmark Guide</h4>
                                </div>
                                <div className="w-full">
                                    <LandmarkGuideImage landmarkKey={activeGuideKey} />
                                </div>
                            </section>
                        );
                    })()}

                </div>
            </div>

            {/* Footer Action */}
            <div className="flex justify-end px-2 pb-2 relative z-10">
                <button
                    onClick={() => {
                        captureFullResSnapshot();
                        setPlannerType('long-leg');
                        setFemoralCutSim(null);
                        setTibialCutSim(null);
                        setAppliedFemoralCutSim(null);
                        setAppliedTibialCutSim(null);
                        setPage('results-analysis');
                    }}
                    disabled={!longLegResults.cpak || longLegResults.cpak === '--'}
                    className={`group relative py-2 px-6 rounded-sm transition-all duration-300 ease-out flex items-center gap-2
                        ${(!longLegResults.cpak || longLegResults.cpak === '--')
                            ? 'bg-[#252525] border border-[#333333] text-gray-500 cursor-not-allowed'
                            : 'bg-[#6D282C] border border-[#893338] shadow-[0_4px_20px_rgba(109,40,44,0.4)] hover:bg-[#893338] hover:border-[#a04046] hover:shadow-[0_0_30px_rgba(109,40,44,0.6)] active:scale-[0.98]'}`}>
                    <div className="absolute inset-0 bg-noise opacity-[0.1] pointer-events-none" />
                    <span className={`relative text-sm font-bold tracking-wider ${(!longLegResults.cpak || longLegResults.cpak === '--') ? 'text-gray-500' : 'text-white'}`}>
                        GO TO ANALYSIS
                    </span>
                    <svg xmlns="http://www.w3.org/2000/svg" className="relative h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7l5 5m0 0l-5 5m5-5H6" />
                    </svg>
                    {(!longLegResults.cpak || longLegResults.cpak === '--') ? null : (
                        <>
                            <div className="absolute top-0 left-0 w-2 h-2 border-t border-l border-[#ff8fa3]/30 transition-colors group-hover:border-white/50" />
                            <div className="absolute bottom-0 right-0 w-2 h-2 border-b border-r border-[#ff8fa3]/30 transition-colors group-hover:border-white/50" />
                        </>
                    )}
                </button>
            </div>
        </div>
    );
};

export default LongLegPlannerPage;