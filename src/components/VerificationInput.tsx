import React, { useCallback, useRef, useState } from 'react';
import {
  FileText,
  ImagePlus,
  Mic,
  MicOff,
  SearchCheck,
  X,
  AlertCircle,
} from 'lucide-react';
import type { InputMode } from '../types/verification';
import { useSpeechRecognition } from '../hooks/useSpeechRecognition';

interface VerificationInputProps {
  mode: InputMode;
  onModeChange: (mode: InputMode) => void;
  text: string;
  onTextChange: (value: string) => void;
  imageFile: File | null;
  imagePreviewUrl: string | null;
  onImageSelect: (file: File | null) => void;
  onSubmit: () => void;
  disabled: boolean;
  maxTextLength: number;
  maxImageSizeMb: number;
  validationError: string | null;
  onClearValidationError: () => void;
}

const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const VerificationInput: React.FC<VerificationInputProps> = ({
  mode,
  onModeChange,
  text,
  onTextChange,
  imageFile,
  imagePreviewUrl,
  onImageSelect,
  onSubmit,
  disabled,
  maxTextLength,
  maxImageSizeMb,
  validationError,
  onClearValidationError,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);

  const handleFinalTranscript = useCallback(
    (transcript: string) => {
      onClearValidationError();
      const trimmed = text.trim();
      const next = trimmed ? `${trimmed} ${transcript}` : transcript;
      onTextChange(next.slice(0, maxTextLength));
    },
    [text, onTextChange, maxTextLength, onClearValidationError]
  );

  const speech = useSpeechRecognition(handleFinalTranscript);

  const validateAndAcceptFile = (file: File) => {
    setFileError(null);
    onClearValidationError();
    const extAllowed = /\.(jpe?g|png|webp|gif)$/i.test(file.name);
    const mimeOk =
      ALLOWED_TYPES.includes(file.type) ||
      file.type === 'image/x-png' ||
      file.type === 'image/jpg' ||
      file.type === 'image/pjpeg' ||
      ((file.type === '' || file.type === 'application/octet-stream') && extAllowed);
    if (!mimeOk) {
      setFileError('Unsupported file type. Please upload a JPEG, PNG, WebP, or GIF image.');
      return;
    }
    if (file.size > maxImageSizeMb * 1024 * 1024) {
      setFileError(`Image exceeds the ${maxImageSizeMb} MB limit.`);
      return;
    }
    onImageSelect(file);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) validateAndAcceptFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (disabled) return;
    const file = e.dataTransfer.files?.[0];
    if (file) validateAndAcceptFile(file);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (speech.isListening) {
      speech.stop();
    }
    onSubmit();
  };

  const canSubmit =
    !disabled &&
    (mode === 'text_only' ? text.trim().length > 0 : Boolean(imageFile) || text.trim().length > 0);

  return (
    <form
      onSubmit={handleFormSubmit}
      className="bg-[#F3F0FA] border border-slate-200 rounded-xl p-5 sm:p-7 space-y-6 fc-enter fc-card-soft"
    >
      {/* Mode Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-slate-100 pb-5">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Submit Evidence for Verification
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Select multimodal image verification or standalone claim checking.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Input mode"
          className="inline-flex items-center p-1 bg-[#E7E6F4] rounded-lg self-start sm:self-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'image_text'}
            disabled={disabled}
            onClick={() => {
              onModeChange('image_text');
              onClearValidationError();
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium rounded-md fc-tab whitespace-nowrap shrink-0 min-h-[40px] cursor-pointer ${
              mode === 'image_text'
                ? 'bg-[#F5F5FC] text-slate-900 shadow-sm'
                : 'text-slate-600'
            }`}
          >
            <ImagePlus className="w-4 h-4 shrink-0" />
            Image + Text
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'text_only'}
            disabled={disabled}
            onClick={() => {
              onModeChange('text_only');
              onClearValidationError();
            }}
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium rounded-md fc-tab whitespace-nowrap shrink-0 min-h-[40px] cursor-pointer ${
              mode === 'text_only'
                ? 'bg-[#F5F5FC] text-slate-900 shadow-sm'
                : 'text-slate-600'
            }`}
          >
            <FileText className="w-4 h-4 shrink-0" />
            Text Only
          </button>
        </div>
      </div>

      {/* Mode A: Image Upload */}
      {mode === 'image_text' && (
        <div className="space-y-2.5">
          <label className="block text-sm font-medium text-slate-800">
            Uploaded Image
            <span className="text-slate-400 font-normal ml-1.5">
              (JPEG, PNG, WebP, or GIF · Max {maxImageSizeMb} MB)
            </span>
          </label>

          {!imageFile || !imagePreviewUrl ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                if (!disabled) setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              onClick={() => !disabled && fileInputRef.current?.click()}
              onKeyDown={(e) => {
                if ((e.key === 'Enter' || e.key === ' ') && !disabled) {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              role="button"
              tabIndex={0}
              aria-label="Upload an image for verification"
              className={`border border-dashed rounded-xl px-5 py-8 text-center fc-dropzone cursor-pointer ${
                isDragging
                  ? 'border-[#1D4ED8] bg-blue-50/70'
                  : 'border-slate-300 bg-[#F1F4FA]'
              } ${disabled ? 'opacity-60 pointer-events-none' : ''}`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif"
                onChange={handleFileChange}
                className="sr-only"
                disabled={disabled}
              />
              <ImagePlus className="w-7 h-7 mx-auto text-slate-400 mb-2.5" />
              <p className="text-sm font-medium text-slate-800">
                Drop an image here, or <span className="text-[#1D4ED8] underline underline-offset-2">browse files</span>
              </p>
              <p className="text-xs text-slate-500 mt-1.5 max-w-md mx-auto">
                Images are analyzed in memory and never permanently stored. Works with or without embedded text.
              </p>
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row gap-4 items-start border border-slate-200 rounded-xl p-3.5 bg-[#F5F5FC]">
              <div className="w-full sm:w-44 h-36 rounded-lg overflow-hidden bg-[#EAE9F6] border border-slate-200 shrink-0 flex items-center justify-center">
                <img
                  src={imagePreviewUrl}
                  alt="Preview of image queued for verification"
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
              <div className="flex-1 min-w-0 space-y-1.5 pt-0.5">
                <p className="text-sm font-medium text-slate-900 truncate">
                  {imageFile.name}
                </p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 font-mono tabular-nums">
                  <span>
                    {(
                      imageFile.type.replace('image/', '').replace('x-', '') ||
                      imageFile.name.split('.').pop() ||
                      'IMAGE'
                    ).toUpperCase()}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatFileSize(imageFile.size)}</span>
                </div>
                <p className="text-xs text-slate-500 pt-1 leading-relaxed">
                  Ready for Gemini visual content inspection, EXIF header extraction, and Tesseract.js OCR scan.
                </p>
                <div className="flex flex-wrap gap-2 pt-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => fileInputRef.current?.click()}
                    className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-[#F5F5FC] border border-slate-300 rounded-md fc-btn fc-btn-soft cursor-pointer min-h-[36px]"
                  >
                    Replace image
                  </button>
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => {
                      onImageSelect(null);
                      setFileError(null);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-red-700 bg-[#F5F5FC] border border-red-200 rounded-md hover:bg-red-50 fc-btn fc-btn-peach cursor-pointer min-h-[36px]"
                  >
                    <X className="w-3.5 h-3.5" />
                    Remove
                  </button>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,.jpg,.jpeg,.png,.webp,.gif"
                  onChange={handleFileChange}
                  className="sr-only"
                  disabled={disabled}
                />
              </div>
            </div>
          )}

          {fileError && (
            <p className="flex items-center gap-1.5 text-xs text-red-700" role="alert">
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
              {fileError}
            </p>
          )}
        </div>
      )}

      {/* Claim / Caption Text Input with Voice Typing */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="claim-input" className="text-sm font-medium text-slate-800">
            {mode === 'image_text'
              ? 'Associated Caption, Description, or Claim'
              : 'Factual Claim to Verify'}
            {mode === 'image_text' && (
              <span className="text-slate-400 font-normal ml-1.5">(Optional if image uploaded)</span>
            )}
          </label>
          <span className="text-xs font-mono text-slate-400 tabular-nums shrink-0">
            {text.length}/{maxTextLength}
          </span>
        </div>

        <div className="relative">
          <textarea
            id="claim-input"
            value={text}
            onChange={(e) => {
              onTextChange(e.target.value.slice(0, maxTextLength));
              onClearValidationError();
            }}
            disabled={disabled}
            rows={mode === 'text_only' ? 5 : 4}
            placeholder={
              mode === 'image_text'
                ? 'Paste the social media caption, headline, or claim accompanying this image...'
                : 'Enter a factual claim, news headline, statistic, or public statement to verify against web evidence...'
            }
            className="w-full rounded-xl border border-slate-300 bg-[#F1F4FA] px-4 py-3 pr-14 text-sm sm:text-base text-slate-900 placeholder:text-slate-400 leading-relaxed fc-input resize-y min-h-[112px] disabled:bg-[#EAE9F6] disabled:text-slate-500"
          />

          <button
            type="button"
            onClick={speech.toggle}
            disabled={disabled}
            title={
              !speech.supported
                ? 'Voice typing is not supported in this browser'
                : speech.isListening
                ? 'Stop voice typing'
                : 'Start voice typing'
            }
            aria-label={speech.isListening ? 'Stop voice typing' : 'Start voice typing'}
            aria-pressed={speech.isListening}
            className={`absolute right-3 bottom-3 inline-flex items-center justify-center w-10 h-10 rounded-lg border fc-btn cursor-pointer ${
              speech.isListening
                ? 'bg-red-600 text-white border-red-600 hover:bg-red-700 fc-btn-peach'
                : speech.supported
                ? 'bg-[#E8E7F5] text-slate-700 border-slate-200 fc-btn-soft'
                : 'bg-[#E8E7F5] text-slate-400 border-slate-200'
            }`}
          >
            {speech.isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
        </div>

        {/* Live speech transcription feedback */}
        {speech.isListening && (
          <div className="flex items-center justify-between gap-3 px-3 py-2 bg-red-50 border border-red-200 rounded-lg text-xs text-red-800">
            <span className="truncate">
              Listening… {speech.interimText ? `"${speech.interimText}"` : 'Speak clearly into your microphone.'}
            </span>
            <button
              type="button"
              onClick={speech.stop}
              className="font-medium underline underline-offset-2 shrink-0 cursor-pointer"
            >
              Stop
            </button>
          </div>
        )}

        {speech.error && (
          <div
            role="alert"
            className="flex items-start justify-between gap-2 px-3 py-2 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-900"
          >
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
              <span>{speech.error}</span>
            </div>
            <button
              type="button"
              onClick={speech.clearError}
              className="text-amber-700 hover:text-amber-900 shrink-0 cursor-pointer"
              aria-label="Dismiss voice error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <p className="text-xs text-slate-500">
          Voice input converts speech to editable text in your browser before verification. Audio files are not uploaded.
        </p>
      </div>

      {/* Validation error */}
      {validationError && (
        <div
          role="alert"
          className="flex items-start gap-2 px-3.5 py-2.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
          <span>{validationError}</span>
        </div>
      )}

      {/* Submit Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
        <p className="text-xs text-slate-500 leading-relaxed">
          {mode === 'image_text'
            ? 'Runs visual inspection, EXIF extraction, OCR scan, claim analysis, web search grounding, and verdict synthesis.'
            : 'Skips image stages and runs claim extraction, web search grounding, and verdict synthesis.'}
        </p>

        <button
          type="submit"
          disabled={!canSubmit}
          className="inline-flex items-center justify-center gap-2 px-6 py-3 text-sm font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:bg-slate-300 disabled:text-slate-500 rounded-lg fc-btn whitespace-nowrap shrink-0 min-h-[44px] cursor-pointer disabled:cursor-not-allowed"
        >
          <SearchCheck className="w-4 h-4 shrink-0" />
          {disabled ? 'Verifying…' : 'Verify Now'}
        </button>
      </div>
    </form>
  );
};
