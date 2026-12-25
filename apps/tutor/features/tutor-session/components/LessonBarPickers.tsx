"use client";

import { Check, ChevronDown, Gauge, Languages } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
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
const MENU_GAP_PX = 8;
const MENU_EDGE_PX = 8;
const MENU_WIDTH_PX = 216;
const MENU_MAX_HEIGHT_PX = 288;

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

function placeMenu(trigger: HTMLElement, menu: HTMLElement | null): CSSProperties {
  const rect = trigger.getBoundingClientRect();
  const estimatedHeight = menu?.offsetHeight || MENU_MAX_HEIGHT_PX;
  const spaceAbove = rect.top - MENU_GAP_PX - MENU_EDGE_PX;
  const spaceBelow = window.innerHeight - rect.bottom - MENU_GAP_PX - MENU_EDGE_PX;
  const openUp = spaceAbove >= Math.min(estimatedHeight, 160) || spaceAbove >= spaceBelow;
  const maxHeight = Math.max(120, Math.min(MENU_MAX_HEIGHT_PX, openUp ? spaceAbove : spaceBelow));
  const width = Math.min(MENU_WIDTH_PX, window.innerWidth - MENU_EDGE_PX * 2);
  const right = Math.min(
    window.innerWidth - width - MENU_EDGE_PX,
    Math.max(MENU_EDGE_PX, window.innerWidth - rect.right),
  );
  return {
    position: "fixed",
    right,
    width,
    maxHeight,
    zIndex: 80,
    ...(openUp
      ? { bottom: window.innerHeight - rect.top + MENU_GAP_PX, top: "auto" }
      : { top: rect.bottom + MENU_GAP_PX, bottom: "auto" }),
  };
}

function useBarMenu() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node;
      if (rootRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
    };
    // Captured on window: a live lesson binds Escape to stop teaching, and
    // must not see this key while a picker is open.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [close, open]);

  return { open, setOpen, close, rootRef, triggerRef, menuRef };
}

function BarTrigger({
  label,
  ariaLabel,
  title,
  open,
  compact,
  prominent,
  icon: Icon,
  buttonRef,
  onClick,
}: {
  label: string;
  ariaLabel: string;
  title: string;
  open: boolean;
  compact: boolean;
  prominent: boolean;
  icon: typeof Languages;
  buttonRef: RefObject<HTMLButtonElement | null>;
  onClick: () => void;
}) {
  return (
    <button
      ref={buttonRef}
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
  menuRef,
  triggerRef,
  children,
}: {
  label: string;
  menuRef: RefObject<HTMLDivElement | null>;
  triggerRef: RefObject<HTMLButtonElement | null>;
  children: ReactNode;
}) {
  const [style, setStyle] = useState<CSSProperties>({
    position: "fixed",
    visibility: "hidden",
    zIndex: 80,
  });

  useLayoutEffect(() => {
    const place = () => {
      const trigger = triggerRef.current;
      if (!trigger) return;
      setStyle(placeMenu(trigger, menuRef.current));
    };
    place();
    const selected =
      menuRef.current?.querySelector<HTMLElement>('[aria-selected="true"]') ??
      menuRef.current?.querySelector<HTMLElement>('[role="option"]');
    selected?.focus({ preventScroll: true });
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [menuRef, triggerRef]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={menuRef}
      role="listbox"
      aria-label={label}
      className="overflow-y-auto rounded-2xl border border-stroke p-1 shadow-xl"
      style={{ ...style, backgroundColor: "var(--ink-850)" }}
    >
      <p
        className="px-3 pb-1.5 pt-2 text-[0.6875rem] font-medium"
        style={{ color: "var(--text-faint)" }}
      >
        {label}
      </p>
      {children}
    </div>,
    document.body,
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
  const { open, setOpen, close, rootRef, triggerRef, menuRef } = useBarMenu();
  const english = audioLanguage === "english" || !hinglishAvailable;
  const label = languageLabel(audioLanguage, accent, hinglishAvailable);

  const selectEnglish = useCallback(
    (nextAccent: TutorAccent) => {
      onChange({ audioLanguage: "english", accent: nextAccent });
      close(true);
    },
    [close, onChange],
  );

  const selectLanguage = useCallback(
    (language: TutorAudioLanguage) => {
      onChange({ audioLanguage: language });
      close(true);
    },
    [close, onChange],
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
        buttonRef={triggerRef}
        onClick={() => setOpen((current) => !current)}
      />
      {open ? (
        <BarMenu label="Language" menuRef={menuRef} triggerRef={triggerRef}>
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
  const { open, setOpen, close, rootRef, triggerRef, menuRef } = useBarMenu();
  const label = formatSpeed(value);

  const select = useCallback(
    (speed: number) => {
      onChange(speed);
      close(true);
    },
    [close, onChange],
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
        buttonRef={triggerRef}
        onClick={() => setOpen((current) => !current)}
      />
      {open ? (
        <BarMenu label="Playback speed" menuRef={menuRef} triggerRef={triggerRef}>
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
