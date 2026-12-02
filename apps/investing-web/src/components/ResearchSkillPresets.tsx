import {
  RESEARCH_PRESETS,
  type ResearchPreset,
  type ResearchPresetContext,
} from "../lib/researchPresets.js";

/** One-click Research Skill presets: a strip of pill buttons under a hairline
 *  caption. No new palette: hairline border, Surface 2 hover, the global blue
 *  focus ring, 50% opacity while disabled. `pressable` carries the tactile
 *  press and drops it under prefers-reduced-motion. */
export function ResearchSkillPresets({
  context,
  onRun,
  disabled = false,
  disabledReason = null,
  runningPresetId = null,
  presets = RESEARCH_PRESETS,
  className,
}: {
  context: ResearchPresetContext;
  onRun: (preset: ResearchPreset, prompt: string) => void;
  disabled?: boolean;
  disabledReason?: string | null;
  runningPresetId?: string | null;
  presets?: readonly ResearchPreset[];
  className?: string;
}) {
  return (
    <div className={className} data-research-presets="">
      <p className="text-xs font-semibold text-muted-foreground">Research skills</p>
      <ul className="mt-2 flex flex-wrap gap-2">
        {presets.map((preset) => {
          const running = runningPresetId === preset.id;
          return (
            <li key={preset.id}>
              <button
                type="button"
                data-research-preset={preset.id}
                title={preset.description}
                aria-label={`${preset.label}: ${preset.description}`}
                aria-busy={running || undefined}
                disabled={disabled || running}
                onClick={() => onRun(preset, preset.buildPrompt(context))}
                className="pressable rounded-pill border border-border bg-card px-4 py-2 text-sm font-semibold text-foreground hover:bg-secondary/40 disabled:pointer-events-none disabled:opacity-50"
              >
                {preset.label}
              </button>
            </li>
          );
        })}
      </ul>
      {disabled && disabledReason && (
        <p className="mt-2 text-xs leading-5 text-muted-foreground">{disabledReason}</p>
      )}
    </div>
  );
}
