import React, { useEffect, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type {
  LanguageCode,
  OverviewSettings,
  OverviewSlide,
  OverviewTargetTab,
} from '../types/mytime';

interface OverviewSliderProps {
  slides: OverviewSlide[];
  settings: OverviewSettings;
  language: LanguageCode;
  canManage?: boolean;
  metricsSummary?: {
    totalReminders: number;
    todayReminders: number;
    completionRatePct: number;
  };
  onNavigate?: (tab: OverviewTargetTab) => void;
  previewMode?: boolean;
}

export const OverviewSlider: React.FC<OverviewSliderProps> = ({
  slides,
  settings,
  language,
  canManage = false,
  metricsSummary,
  onNavigate,
  previewMode = false,
}) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(!settings.auto_play);
  const [hovered, setHovered] = useState(false);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    setIsPaused(!settings.auto_play);
  }, [settings.auto_play]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    const handler = (e: MediaQueryListEvent) => setReducedMotion(e.matches);
    mq.addEventListener('change', handler);
    return () => mq.removeEventListener('change', handler);
  }, []);

  // Keep activeIndex in bounds whenever slides change dynamically
  useEffect(() => {
    if (slides.length === 0) {
      setActiveIndex(0);
    } else if (activeIndex >= slides.length) {
      setActiveIndex(0);
    }
  }, [slides.length, activeIndex]);

  const intervalMs = Math.max(1, settings.rotation_interval_seconds || 3) * 1000;

  useEffect(() => {
    if (previewMode || slides.length <= 1 || isPaused || hovered || reducedMotion) {
      return;
    }
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slides.length);
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [slides.length, isPaused, hovered, intervalMs, previewMode, reducedMotion]);

  if (slides.length === 0) {
    return (
      <section
        aria-label="Overview Slider"
        className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] h-[220px] sm:h-[248px] p-6 flex flex-col items-center justify-center text-center gap-3"
      >
        <Sparkles className="w-7 h-7 text-[#4A90E2]" aria-hidden="true" />
        <div className="space-y-1 max-w-md">
          <h2 className="text-base font-bold text-[#000000]">
            {language === 'bn'
              ? 'কোনো সক্রিয় ওভারভিউ স্লাইড নেই'
              : 'No Active Overview Slides'}
          </h2>
          <p className="text-xs text-[#000000]">
            {language === 'bn'
              ? 'অ্যাডমিন প্যানেল থেকে নতুন ওভারভিউ স্লাইড যোগ বা সক্রিয় করুন।'
              : 'Create or enable overview slides in Admin Overview Management.'}
          </p>
        </div>
        {canManage && onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('admin')}
            className="px-4 py-2 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-xs font-semibold cursor-pointer flex items-center gap-1.5"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {language === 'bn' ? 'স্লাইড ম্যানেজ করুন' : 'Manage Overview Slides'}
            </span>
          </button>
        )}
      </section>
    );
  }

  const safeIndex = activeIndex % slides.length;
  const current = slides[safeIndex];
  const hasImage = Boolean(current.image_url) && !failedImages[current.id];

  const handlePrev = () => {
    setActiveIndex((prev) => (prev - 1 + slides.length) % slides.length);
  };

  const handleNext = () => {
    setActiveIndex((prev) => (prev + 1) % slides.length);
  };

  return (
    <section
      aria-label="Overview Slider"
      data-testid="overview-slider"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="relative border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] overflow-hidden h-[256px] sm:h-[268px]"
    >
      {/* Fixed-height slide viewport for zero CLS */}
      <div className="relative h-full w-full">
        {slides.map((slide, idx) => {
          const isCurrent = idx === safeIndex;
          const slideHasImage = Boolean(slide.image_url) && !failedImages[slide.id];
          return (
            <div
              key={slide.id}
              aria-hidden={!isCurrent}
              data-testid={isCurrent ? 'active-overview-slide' : undefined}
              className={`absolute inset-0 grid grid-cols-1 sm:grid-cols-12 transition-all duration-300 ease-out ${
                isCurrent
                  ? 'opacity-100 translate-x-0 pointer-events-auto z-10'
                  : 'opacity-0 translate-x-4 pointer-events-none z-0'
              }`}
            >
              {/* Content Column */}
              <div
                className={`${
                  slideHasImage ? 'sm:col-span-7' : 'sm:col-span-12'
                } p-5 sm:p-6 flex flex-col justify-between bg-[#FFFFFF] min-w-0`}
              >
                <div className="space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-mono font-semibold text-[#4A90E2] tracking-wide">
                      {language === 'bn' ? 'ওভারভিউ' : 'OVERVIEW'} ·{' '}
                      {String(idx + 1).padStart(2, '0')} /{' '}
                      {String(slides.length).padStart(2, '0')}
                    </span>

                    {settings.show_metrics_overlay && metricsSummary && (
                      <span className="text-xs font-mono text-[#000000] tabular-nums hidden md:inline">
                        {language === 'bn' ? 'মোট' : 'Total'}: {metricsSummary.totalReminders} ·{' '}
                        {language === 'bn' ? 'আজ' : 'Today'}: {metricsSummary.todayReminders} ·{' '}
                        {metricsSummary.completionRatePct}%
                      </span>
                    )}
                  </div>

                  <h2 className="text-lg sm:text-xl font-bold text-[#000000] line-clamp-2 leading-snug">
                    {slide.title}
                  </h2>

                  {slide.description && (
                    <p className="text-xs sm:text-sm text-[#000000] line-clamp-2 sm:line-clamp-3 leading-relaxed">
                      {slide.description}
                    </p>
                  )}
                </div>

                {/* Bottom Controls Bar inside fixed box */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#4A90E2]/30">
                  <div className="flex items-center gap-2">
                    {slide.cta_label && onNavigate && (
                      <button
                        type="button"
                        onClick={() => {
                          const url = slide.cta_url;
                          if (url && /^https:\/\//.test(url)) {
                            window.open(url, '_blank', 'noopener,noreferrer');
                          } else if (url && url.startsWith('/')) {
                            const seg = url.replace(/^\/+/, '').split(/[/?#]/)[0];
                            onNavigate((seg || 'dashboard') as OverviewTargetTab);
                          } else {
                            onNavigate(slide.cta_tab || 'dashboard');
                          }
                        }}
                        className="px-3.5 py-2 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-xs font-semibold cursor-pointer whitespace-nowrap"
                      >
                        {slide.cta_label}
                      </button>
                    )}
                    {canManage && onNavigate && !previewMode && (
                      <button
                        type="button"
                        onClick={() => onNavigate('admin')}
                        className="px-3 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold cursor-pointer flex items-center gap-1 whitespace-nowrap"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5 text-[#4A90E2]" aria-hidden="true" />
                        <span className="hidden sm:inline">
                          {language === 'bn' ? 'স্লাইড এডিট' : 'Manage'}
                        </span>
                      </button>
                    )}
                  </div>

                  {slides.length > 1 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setIsPaused((p) => !p)}
                        aria-label={isPaused ? 'Resume slider' : 'Pause slider'}
                        data-testid="slider-pause-toggle"
                        className="p-2 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] cursor-pointer"
                      >
                        {isPaused ? (
                          <Play className="w-3.5 h-3.5 text-[#4A90E2]" aria-hidden="true" />
                        ) : (
                          <Pause className="w-3.5 h-3.5 text-[#4A90E2]" aria-hidden="true" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handlePrev}
                        aria-label="Previous slide"
                        data-testid="slider-prev"
                        className="p-2 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5 text-[#4A90E2]" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={handleNext}
                        aria-label="Next slide"
                        data-testid="slider-next"
                        className="p-2 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] cursor-pointer"
                      >
                        <ChevronRight className="w-3.5 h-3.5 text-[#4A90E2]" aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </div>
              </div>

              {/* Optional Banner Image Column (desktop & tablet right panel) */}
              {slideHasImage && (
                <div className="hidden sm:block sm:col-span-5 relative h-full border-l border-[#4A90E2]/30 bg-[#4A90E2]/10 overflow-hidden">
                  <img
                    src={slide.image_url!}
                    alt={slide.title}
                    onError={() =>
                      setFailedImages((prev) => ({ ...prev, [slide.id]: true }))
                    }
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
            </div>
          );
        })}

        {/* Mobile background thumbnail indicator when image exists */}
        {hasImage && (
          <div className="sr-only">
            {current.title}
          </div>
        )}
      </div>

      {/* Indicator Dots Overlay Bar */}
      {slides.length > 1 && (
        <div
          className="absolute bottom-2 left-1/2 -translate-x-1/2 z-20 hidden sm:flex items-center gap-1.5"
          role="tablist"
          aria-label="Slide selector"
        >
          {slides.map((s, idx) => {
            const active = idx === safeIndex;
            return (
              <button
                key={s.id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={`Slide ${idx + 1}: ${s.title}`}
                onClick={() => setActiveIndex(idx)}
                className={`h-2 rounded-full transition-all cursor-pointer ${
                  active
                    ? 'w-6 bg-[#4A90E2]'
                    : 'w-2 border border-[#4A90E2] bg-[#FFFFFF]'
                }`}
              />
            );
          })}
        </div>
      )}
    </section>
  );
};
