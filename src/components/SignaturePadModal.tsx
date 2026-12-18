import React, { useRef, useState, useEffect } from 'react';
import { X, Eraser, Check, PenTool, Type, Calendar, ShieldCheck, FileText, Eye, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { formatDate } from '../lib/utils';

interface SignaturePadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (signatureDataUrl: string, formattedDate: string) => void | Promise<void>;
  title?: string;
  signerName: string;
  roleDescription?: string;
  defaultDate?: string;
  requireDocumentReview?: boolean;
  documentTitle?: string;
  documentReviewedConfirmed?: boolean;
  onOpenDocumentReview?: () => void;
}

export const SignaturePadModal: React.FC<SignaturePadModalProps> = ({
  isOpen,
  onClose,
  onSave,
  title = 'Digital Signature Verification',
  signerName,
  roleDescription = 'Trainee Attendance Verification',
  defaultDate,
  requireDocumentReview = false,
  documentTitle,
  documentReviewedConfirmed = true,
  onOpenDocumentReview
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasDrawn, setHasDrawn] = useState(false);
  const [mode, setMode] = useState<'draw' | 'type'>('draw');
  const [typedName, setTypedName] = useState(signerName || '');
  const [selectedFont, setSelectedFont] = useState<'cursive' | 'serif' | 'script'>('cursive');
  const [reviewAttested, setReviewAttested] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  
  // Format current date in strict DD-MMM-YYYY format
  const formattedToday = formatDate(defaultDate || new Date());

  useEffect(() => {
    if (signerName) {
      setTypedName(signerName);
    }
  }, [signerName]);

  useEffect(() => {
    if (isOpen) {
      setReviewAttested(false);
      setHasDrawn(false);
      setSaving(false);
      savingRef.current = false;
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || mode !== 'draw') return;

    const initOrResizeCanvas = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;

      // Preserve existing signature pixels across mobile resize / orientation changes
      let snapshot: HTMLCanvasElement | null = null;
      if (hasDrawn && canvas.width > 0 && canvas.height > 0) {
        snapshot = document.createElement('canvas');
        snapshot.width = canvas.width;
        snapshot.height = canvas.height;
        snapshot.getContext('2d')?.drawImage(canvas, 0, 0);
      }

      const dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(rect.width * dpr);
      canvas.height = Math.round(rect.height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Draw baseline guide
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(24, rect.height - 32);
      ctx.lineTo(rect.width - 24, rect.height - 32);
      ctx.stroke();

      if (snapshot) {
        ctx.drawImage(snapshot, 0, 0, rect.width, rect.height);
      }

      ctx.setLineDash([]);
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
    };

    const timer = setTimeout(initOrResizeCanvas, 50);
    const ro = typeof ResizeObserver !== 'undefined' && canvasRef.current
      ? new ResizeObserver(() => initOrResizeCanvas())
      : null;
    if (ro && canvasRef.current) ro.observe(canvasRef.current);

    return () => {
      clearTimeout(timer);
      ro?.disconnect();
    };
  }, [isOpen, mode, hasDrawn]);

  if (!isOpen) return null;

  const getCoordinates = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    if ('touches' in e) {
      const touch = e.touches[0];
      return {
        x: touch.clientX - rect.left,
        y: touch.clientY - rect.top
      };
    } else {
      return {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top
      };
    }
  };

  const startDrawing = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { x, y } = getCoordinates(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    setIsDrawing(true);
    setHasDrawn(true);
  };

  const draw = (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { x, y } = getCoordinates(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const stopDrawing = () => {
    setIsDrawing(false);
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    ctx.clearRect(0, 0, rect.width * dpr, rect.height * dpr);

    // Re-draw baseline
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(30, rect.height - 35);
    ctx.lineTo(rect.width - 30, rect.height - 35);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.strokeStyle = '#0f172a';
    setHasDrawn(false);
  };

  const handleSave = async () => {
    if (saving || savingRef.current) return;
    let signatureUrl = '';

    if (mode === 'draw') {
      const canvas = canvasRef.current;
      if (!canvas || !hasDrawn) return;
      signatureUrl = canvas.toDataURL('image/png');
    } else {
      // Create offscreen canvas for typed cursive signature
      const offscreen = document.createElement('canvas');
      offscreen.width = 460;
      offscreen.height = 140;
      const ctx = offscreen.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = 'transparent';
      ctx.fillRect(0, 0, 460, 140);
      ctx.fillStyle = '#0f172a';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      
      if (selectedFont === 'cursive') {
        ctx.font = 'italic 38px "Brush Script MT", "Caveat", "Segoe Script", cursive';
      } else if (selectedFont === 'serif') {
        ctx.font = 'italic 34px "Georgia", serif';
      } else {
        ctx.font = 'italic 34px "Lucida Handwriting", cursive';
      }

      ctx.fillText(typedName, 230, 70);
      signatureUrl = offscreen.toDataURL('image/png');
    }

    savingRef.current = true;
    setSaving(true);
    try {
      await onSave(signatureUrl, formattedToday);
      onClose();
    } catch (err) {
      console.error('Signature save failed inside modal:', err);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sig-pad-modal-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-xs p-0 sm:p-4"
    >
      <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-xl max-h-[92dvh] shadow-xl border border-slate-200 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 sm:py-4 border-b border-slate-200 bg-slate-50/80 shrink-0">
          <div className="min-w-0">
            <h3 id="sig-pad-modal-title" className="font-semibold text-base text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-primary shrink-0" />
              <span className="truncate">{title}</span>
            </h3>
            <p className="text-xs text-slate-600 mt-0.5 truncate">{roleDescription}</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close signature modal"
            className="min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 flex items-center justify-center p-1.5 hover:bg-slate-200/60 rounded-lg text-slate-500 hover:text-slate-900 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Content */}
        <div className="p-4 sm:p-6 space-y-4 overflow-y-auto touch-scroll flex-1">
          {/* Signer Info Banner */}
          <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 bg-slate-50 rounded-xl border border-slate-200 text-sm">
            <div className="min-w-0">
              <span className="text-xs text-slate-500 block font-medium">Signer Identity</span>
              <strong className="text-slate-900 text-sm font-semibold break-words">{signerName || 'Trainee'}</strong>
            </div>
            <div className="sm:text-right">
              <span className="text-xs text-slate-500 font-medium flex items-center gap-1 sm:justify-end mb-0.5">
                <Calendar className="w-3.5 h-3.5" /> Date (DD-MMM-YYYY)
              </span>
              <span className="font-mono text-xs font-semibold text-primary px-2 py-0.5 bg-primary/10 border border-primary/20 rounded-md tabular-nums inline-block">
                {formattedToday}
              </span>
            </div>
          </div>

          {/* Mode Switcher */}
          <div className="flex p-1 bg-slate-100 border border-slate-200 rounded-lg gap-1">
            <button
              type="button"
              onClick={() => setMode('draw')}
              aria-pressed={mode === 'draw'}
              className={`flex-1 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 py-2 text-xs font-semibold rounded-md transition-all ${
                mode === 'draw' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PenTool className="w-3.5 h-3.5" />
              Draw Signature
            </button>
            <button
              type="button"
              onClick={() => setMode('type')}
              aria-pressed={mode === 'type'}
              className={`flex-1 min-h-[44px] sm:min-h-0 flex items-center justify-center gap-2 py-2 text-xs font-semibold rounded-md transition-all ${
                mode === 'type' ? 'bg-white text-slate-900 shadow-2xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Type className="w-3.5 h-3.5" />
              Type &amp; Adopt Signature
            </button>
          </div>

          {/* Canvas or Typed Input */}
          {mode === 'draw' ? (
            <div className="space-y-2">
              <div className="relative border-2 border-dashed border-slate-300 rounded-xl bg-white overflow-hidden touch-none h-44 sm:h-44">
                <canvas
                  ref={canvasRef}
                  onMouseDown={startDrawing}
                  onMouseMove={draw}
                  onMouseUp={stopDrawing}
                  onMouseLeave={stopDrawing}
                  onTouchStart={startDrawing}
                  onTouchMove={draw}
                  onTouchEnd={stopDrawing}
                  className="w-full h-full cursor-crosshair block touch-none"
                />
                {!hasDrawn && (
                  <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center text-slate-400 text-xs gap-1 px-4 text-center">
                    <PenTool className="w-5 h-5 opacity-50" />
                    <span>Sign above this line using finger or mouse</span>
                  </div>
                )}
              </div>
              <div className="flex items-center justify-between text-xs text-slate-500 px-1">
                <span>Draw your official legal signature</span>
                <button
                  type="button"
                  onClick={handleClear}
                  className="min-h-[36px] sm:min-h-0 px-2 flex items-center gap-1 text-rose-600 hover:underline font-medium"
                >
                  <Eraser className="w-3.5 h-3.5" /> Clear Signature
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label htmlFor="sig-typed-name" className="text-xs font-semibold text-slate-700 block mb-1.5">Enter Your Name</label>
                <input
                  id="sig-typed-name"
                  type="text"
                  value={typedName}
                  onChange={(e) => setTypedName(e.target.value)}
                  placeholder="Type your full legal name"
                  className="w-full h-10 px-3 bg-white border border-slate-200 rounded-lg text-sm text-slate-900 placeholder:text-slate-400 outline-none focus:border-primary focus:ring-2 focus:ring-primary/20 transition-all"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1.5">Choose Signature Style</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedFont('cursive')}
                    className={`p-3 border rounded-lg text-center text-sm italic font-serif transition-colors ${
                      selectedFont === 'cursive' ? 'border-primary bg-primary/5 text-primary font-semibold' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                    style={{ fontFamily: 'Brush Script MT, cursive' }}
                  >
                    {typedName || 'Style 1'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedFont('serif')}
                    className={`p-3 border rounded-lg text-center text-sm italic transition-colors ${
                      selectedFont === 'serif' ? 'border-primary bg-primary/5 text-primary font-semibold' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                    style={{ fontFamily: 'Georgia, serif' }}
                  >
                    {typedName || 'Style 2'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedFont('script')}
                    className={`p-3 border rounded-lg text-center text-sm italic transition-colors ${
                      selectedFont === 'script' ? 'border-primary bg-primary/5 text-primary font-semibold' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                    style={{ fontFamily: 'Lucida Handwriting, cursive' }}
                  >
                    {typedName || 'Style 3'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Mandatory Document Review Gate */}
          {requireDocumentReview && (
            <div
              className={`p-3.5 rounded-xl border text-xs space-y-2.5 ${
                documentReviewedConfirmed
                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50/80 border-amber-200 text-amber-950'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  {documentReviewedConfirmed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  )}
                  <div>
                    <p className="font-semibold flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5" />
                      Mandatory Document Review Required
                    </p>
                    <p className="text-[11px] opacity-85 mt-0.5">
                      {documentReviewedConfirmed
                        ? `Document reviewed: "${documentTitle || 'Training SOP / Material'}". Confirm attestation below.`
                        : `You must open and review "${documentTitle || 'Training SOP / Material'}" before signing.`}
                    </p>
                  </div>
                </div>
                {onOpenDocumentReview && (
                  <button
                    type="button"
                    onClick={onOpenDocumentReview}
                    className="px-2.5 h-8 rounded-lg bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 font-semibold text-[11px] flex items-center gap-1 shrink-0 shadow-2xs"
                  >
                    <Eye className="w-3 h-3" />
                    {documentReviewedConfirmed ? 'View Again' : 'Review Document'}
                  </button>
                )}
              </div>

              <label className="flex items-start gap-2 cursor-pointer select-none pt-2 border-t border-black/10">
                <input
                  type="checkbox"
                  checked={reviewAttested}
                  disabled={!documentReviewedConfirmed}
                  onChange={(e) => setReviewAttested(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded border-slate-400 text-primary focus:ring-primary accent-primary disabled:opacity-50"
                />
                <span className="text-[11px] font-medium leading-snug">
                  I confirm that I have opened, read, and understood the referenced training document before signing this register.
                </span>
              </label>
            </div>
          )}

          {/* Compliance Disclaimer */}
          <div className="text-[11px] text-slate-600 bg-slate-50 p-3 rounded-lg border border-slate-200 leading-relaxed">
            <p>
              I certify under penalty of perjury that this digital signature represents my true legal mark for 21 CFR Part 11 and SOP compliance.
            </p>
          </div>
        </div>

        {/* Footer actions */}
        <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 px-4 sm:px-6 py-3.5 sm:py-4 pb-safe border-t border-slate-200 bg-slate-50/80 shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="min-h-[44px] sm:min-h-0 px-4 h-10 text-sm font-medium bg-white border border-slate-200 text-slate-700 rounded-lg hover:bg-slate-50 transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={
              saving ||
              (mode === 'draw' ? !hasDrawn : !typedName.trim()) ||
              (requireDocumentReview && (!documentReviewedConfirmed || !reviewAttested))
            }
            onClick={handleSave}
            className="min-h-[44px] sm:min-h-0 inline-flex items-center justify-center gap-2 px-5 h-10 text-sm font-medium bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed shadow-2xs"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
            {saving ? 'Saving Signature...' : 'Apply Digital Signature'}
          </button>
        </div>
      </div>
    </div>
  );
};
