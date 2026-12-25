"use client";

import { Check, ChevronDown, Gauge, Languages } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  INDIAN_LANGUAGE_OPTIONS,
  type TutorAccent,
  type TutorAudioLanguage,
} from "@heytutor/tutor-core";
import {
  SPEED_MAX,
  SPEED_MIN,
} from "@/lib/account/lessonSettings";
import { cn } from "@/lib/utils";

const SPEED_STEP = 0.25;

const ENGLISH_ACCENTS: ReadonlyArray<{ accent: TutorAccent; label: string }> = [
  { accent: "india", label: "India" },
  { accent: "uk", label: "UK" },
  { accent: "us", label: "US" },
];

export interface LessonVoiceChoice {
  audioLanguage: TutorAudioLanguage;
  accent?: TutorAccent;
}

function languageLabel(
  audioLanguage: TutorAudioLanguage,
  accent: TutorAccent,
  hinglishAvailable: boolean,
): string {
  if (audioLanguage === "english" || !hinglishAvailable) {
    return ENGLISH_ACCENTS.find((entry) => entry.accent === accent)?.label ?? "India";
  }
  return INDIAN_LANGUAGE_OPTIONS.find((entry) => entry.language === audioLanguage)?.label ?? "India";
}

function speedChoices(): number[] {
  const values: number[] = [];
  for (let speed = SPEED_MIN; speed <= SPEED_MAX + 1e-9; speed += SPEED_STEP) {
    values.push(Number(speed.toFixed(2)));
  }
  return values;
}

function formatSpeed(speed: number): string {
  return `${speed}x`;
}

function useBarMenu() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return { open, setOpen, rootRef };
}

function BarTrigger({
  label,
  ariaLabel,
  title,
  open,
  compact,
  prominent,
  icon: Icon,
  onClick,
}: {
  label: string;
  ariaLabel: string;
  title: string;
  open: boolean;
  compact: boolean;
  prominent: boolean;
  icon: typeof Languages;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-label={ariaLabel}
      title={title}
      className={cn(
        "flex items-center gap-1 rounded-full border border-stroke bg-ink-700 font-medium transition-colors",
        "hover:border-sky-500/35 hover:bg-ink-600 hover:text-sky-200",
        compact ? "h-11 min-h-11 px-2.5 text-xs" : prominent ? "h-10 px-3 text-[13px]" : "h-9 px-2.5 text-xs",
      )}
      style={{ color: "var(--text-soft)" }}
    >
      <Icon className="h-3.5 w-3.5 shrink-0 sm:hidden" strokeWidth={2} aria-hidden />
      <span className="whitespace-nowrap">{label}</span>
      <ChevronDown className="h-3.5 w-3.5 shrink-0" strokeWidth={2} />
    </button>
  );
}

function BarMenu({
  label,
  compact,
  children,
}: {
  label: string;
  compact: boolean;
  children: ReactNode;
}) {
  return (
    <div
      role="listbox"
      aria-label={label}
      className={cn(
        "absolute right-0 z-50 mb-2 max-h-72 w-[13.5rem] overflow-y-auto rounded-2xl border border-stroke p-1 shadow-xl",
        compact ? "bottom-full top-auto" : "bottom-full",
      )}
      style={{ backgroundColor: "var(--ink-850)" }}
    >
      <p
        className="px-3 pb-1.5 pt-2 text-[0.6875rem] font-medium"
        style={{ color: "var(--text-faint)" }}
      >
        {label}
      </p>
      {children}
    </div>
  );
}

function BarOption({
  label,
  selected,
  onClick,
}: {
  label: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="option"
      aria-selected={selected}
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left transition-colors hover:bg-ink-700"
    >
      <Check
        className={cn("h-3.5 w-3.5 shrink-0", selected ? "opacity-100" : "opacity-0")}
        strokeWidth={2.5}
        style={{ color: "var(--sky-500)" }}
      />
      <span className="text-[13px] font-medium" style={{ color: "var(--frost)" }}>
        {label}
      </span>
    </button>
  );
}

export function LessonLanguagePicker({
  audioLanguage,
  accent,
  hinglishAvailable = false,
  onChange,
  compact = false,
  prominent = false,
}: {
  audioLanguage: TutorAudioLanguage;
  accent: TutorAccent;
  hinglishAvailable?: boolean;
  onChange: (choice: LessonVoiceChoice) => void;
  compact?: boolean;
  prominent?: boolean;
}) {
  const { open, setOpen, rootRef } = useBarMenu();
  const english = audioLanguage === "english" || !hinglishAvailable;
  const label = languageLabel(audioLanguage, accent, hinglishAvailable);

  const selectEnglish = useCallback(
    (nextAccent: TutorAccent) => {
      onChange({ audioLanguage: "english", accent: nextAccent });
      setOpen(false);
    },
    [onChange, setOpen],
  );

  const selectLanguage = useCallback(
    (language: TutorAudioLanguage) => {
      onChange({ audioLanguage: language });
      setOpen(false);
    },
    [onChange, setOpen],
  );

  return (
    <div ref={rootRef} className="relative shrink-0">
      <BarTrigger
        label={label}
        ariaLabel={`Select language: ${label}`}
        title="Language"
        open={open}
        compact={compact}
        prominent={prominent}
        icon={Languages}
        onClick={() => setOpen((current) => !current)}
      />
      {open ? (
        <BarMenu label="Language" compact={compact}>
          {ENGLISH_ACCENTS.map((entry) => (
            <BarOption
              key={entry.accent}
              label={entry.label}
              selected={english && accent === entry.accent}
              onClick={() => selectEnglish(entry.accent)}
            />
          ))}
          {hinglishAvailable
            ? INDIAN_LANGUAGE_OPTIONS.map(({ language, label: languageName }) => (
                <BarOption
                  key={language}
                  label={languageName}
                  selected={audioLanguage === language}
                  onClick={() => selectLanguage(language)}
                />
              ))
            : null}
        </BarMenu>
      ) : null}
    </div>
  );
}

export function LessonSpeedPicker({
  value,
  onChange,
  compact = false,
  prominent = false,
}: {
  value: number;
  onChange: (speed: number) => void;
  compact?: boolean;
  prominent?: boolean;
}) {
  const { open, setOpen, rootRef } = useBarMenu();
  const label = formatSpeed(value);

  const select = useCallback(
    (speed: number) => {
      onChange(speed);
      setOpen(false);
    },
    [onChange, setOpen],
  );

  return (
    <div ref={rootRef} className="relative shrink-0">
      <BarTrigger
        label={label}
        ariaLabel={`Select playback speed: ${label}`}
        title="Playback speed"
        open={open}
        compact={compact}
        prominent={prominent}
        icon={Gauge}
        onClick={() => setOpen((current) => !current)}
      />
      {open ? (
        <BarMenu label="Playback speed" compact={compact}>
          {speedChoices().map((speed) => (
            <BarOption
              key={speed}
              label={formatSpeed(speed)}
              selected={speed === value}
              onClick={() => select(speed)}
            />
          ))}
        </BarMenu>
      ) : null}
    </div>
  );
}
