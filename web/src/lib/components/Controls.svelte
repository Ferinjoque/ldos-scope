<script lang="ts">
  import Tabs from './Tabs.svelte';
  import ParamSlider from './ParamSlider.svelte';
  import {
    PRESETS, GATE, GATE_LENGTH, DISORDER, VACANCIES, NNN, ROUGHNESS, FIELD, TEMPERATURE, BIAS, SAMPLES,
    MEASURE_DEFAULTS, fluxPerPlaquette, type Measure, type Params,
  } from '../device';

  type Tab = 'shape' | 'field' | 'disorder' | 'measure';

  interface Props {
    params: Params;
    measure: Measure;
    tab: Tab;
    importNote: string;
    /** Clicks on the device remove atoms. */
    editing: boolean;
    canUndo: boolean;
    canReset: boolean;
    ontab: (t: Tab) => void;
    onedit: () => void;
    onundo: () => void;
    onreset: () => void;
    preview: (patch: Partial<Params>) => void;
    update: (patch: Partial<Params>) => void;
    setMeasure: (patch: Partial<Measure>) => void;
  }

  let { params, measure, tab, importNote, editing, canUndo, canReset, ontab, onedit, onundo, onreset, preview, update, setMeasure }: Props = $props();

  const preset = $derived(PRESETS[params.kind]);
  const base = $derived(preset.defaults);
  const ribbon = $derived(params.kind !== 'wire');
  const flux = $derived(fluxPerPlaquette(params));
  const randomised = $derived(params.disorder > 0 || params.vacancies > 0 || params.roughness > 0);

  const counts = $derived({
    shape: [params.width !== base.width, params.height !== base.height, params.length !== base.length, params.nnn !== 0, params.removed.length > 0].filter(Boolean).length,
    field: [params.gate !== 0, params.field !== 0].filter(Boolean).length,
    disorder: [params.disorder > 0, params.vacancies > 0, params.roughness > 0, measure.samples > 1].filter(Boolean).length,
    measure: [measure.temperature !== MEASURE_DEFAULTS.temperature, measure.bias !== MEASURE_DEFAULTS.bias].filter(Boolean).length,
  });

  const tabs = $derived([
    { value: 'shape' as const, label: 'Shape', count: counts.shape },
    { value: 'field' as const, label: 'Fields', count: counts.field },
    { value: 'disorder' as const, label: 'Disorder', count: counts.disorder },
    { value: 'measure' as const, label: 'Measure', count: counts.measure },
  ]);

  const fmtFlux = (f: number) => (f === 0 ? '0' : `${f < 0 ? '−' : ''}${Math.abs(f).toFixed(4)}`);
</script>

<div class="head">
  <Tabs label="Settings" idPrefix="ctl" {tabs} value={tab} onchange={ontab} />
</div>

<!-- All the panels share one grid cell, so the card is as tall as the
     tallest panel and nothing below or beside it moves when the tab changes. -->
<div class="stack">
  <div class="panel" class:off={tab !== 'shape'} inert={tab !== 'shape'} role="tabpanel" id="ctl-panel-shape" aria-labelledby="ctl-tab-shape">
    <div class="grid">
      <ParamSlider id="width" label={preset.widthLabel} range={preset.width} base={base.width} value={params.width} onlive={(v) => preview({ width: v })} oncommit={(v) => update({ width: v })} />
      {#if preset.height}
        <ParamSlider id="height" label="Height, atoms" range={preset.height} base={base.height} value={params.height} onlive={(v) => preview({ height: v })} oncommit={(v) => update({ height: v })} />
      {/if}
      <ParamSlider id="length" label="Length, cells" range={preset.length} base={base.length} value={params.length} onlive={(v) => preview({ length: v })} oncommit={(v) => update({ length: v })} />
      <ParamSlider
        id="nnn"
        label="Hopping t′"
        unit="eV"
        digits={2}
        range={NNN}
        base={base.nnn}
        value={params.nnn}
        hint={ribbon ? 'Hopping to second neighbours. It breaks electron-hole symmetry and is about −0.1 eV in graphene.' : 'Hopping to second neighbours. It breaks electron-hole symmetry.'}
        onlive={(v) => preview({ nnn: v })}
        oncommit={(v) => update({ nnn: v })}
      />
    </div>
    {#if importNote}<p class="note" role="status">{importNote}</p>{/if}
  </div>
  <div class="panel" class:off={tab !== 'field'} inert={tab !== 'field'} role="tabpanel" id="ctl-panel-field" aria-labelledby="ctl-tab-field">
    <div class="grid">
      <ParamSlider id="gate" label="Gate" unit="eV" digits={2} range={GATE} base={base.gate} value={params.gate} hint="Barrier height in the middle of the device." onlive={(v) => preview({ gate: v })} oncommit={(v) => update({ gate: v })} />
      <ParamSlider id="gate-length" label="Gate length" hint="Share of the device the gate covers." digits={2} range={GATE_LENGTH} base={base.gateLength} value={params.gateLength} onlive={(v) => preview({ gateLength: v })} oncommit={(v) => update({ gateLength: v })} />
      <ParamSlider
        id="field"
        label="Magnetic field"
        unit="T"
        range={FIELD}
        base={base.field}
        value={params.field}
        hint="Perpendicular to the device. Ribbons this narrow need hundreds of tesla for Landau levels."
        onlive={(v) => preview({ field: v })}
        oncommit={(v) => update({ field: v })}
      />
    </div>
  </div>
  <div class="panel" class:off={tab !== 'disorder'} inert={tab !== 'disorder'} role="tabpanel" id="ctl-panel-disorder" aria-labelledby="ctl-tab-disorder">
    <div class="grid">
      <ParamSlider id="disorder" label="Disorder W" unit="eV" digits={2} range={DISORDER} base={base.disorder} value={params.disorder} hint="Onsite energies drawn from −W/2 to W/2." onlive={(v) => preview({ disorder: v })} oncommit={(v) => update({ disorder: v })} />
      <ParamSlider id="vacancies" label="Vacancies" unit="%" digits={1} range={VACANCIES} base={base.vacancies} value={params.vacancies} hint="Atoms removed at random." onlive={(v) => preview({ vacancies: v })} oncommit={(v) => update({ vacancies: v })} />
      <ParamSlider
        id="roughness"
        label="Roughness"
        unit="%"
        range={ROUGHNESS}
        base={base.roughness}
        value={params.roughness}
        hint={ribbon ? 'Edge atoms removed at random. The leads stay clean.' : 'Surface atoms removed at random. The leads stay clean.'}
        onlive={(v) => preview({ roughness: v })}
        oncommit={(v) => update({ roughness: v })}
      />
      <ParamSlider
        id="samples"
        label="Samples averaged"
        range={SAMPLES}
        base={MEASURE_DEFAULTS.samples}
        value={measure.samples}
        hint="Mean and spread of T(E) over this many disorder samples."
        oncommit={(v) => setMeasure({ samples: v })}
      />
    </div>
  </div>
  <div class="panel" class:off={tab !== 'measure'} inert={tab !== 'measure'} role="tabpanel" id="ctl-panel-measure" aria-labelledby="ctl-tab-measure">
    <div class="grid">
      <ParamSlider id="temperature" label="Temperature" unit="K" range={TEMPERATURE} base={MEASURE_DEFAULTS.temperature} value={measure.temperature} hint="Smears T(E) over a few kT around the cursor." onlive={(v) => setMeasure({ temperature: v })} oncommit={(v) => setMeasure({ temperature: v })} />
      <ParamSlider id="bias" label="Bias" unit="V" digits={2} range={BIAS} base={MEASURE_DEFAULTS.bias} value={measure.bias} hint="Splits the lead Fermi levels around the cursor. The current uses the zero-bias T(E)." onlive={(v) => setMeasure({ bias: v })} oncommit={(v) => setMeasure({ bias: v })} />
    </div>
  </div>
</div>

<!-- One row under every tab. What belongs to the tab is on the left. -->
<div class="row">
  {#if tab === 'shape'}
    <button class="btn cut" class:on={editing} type="button" aria-pressed={editing} onclick={onedit}>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
        <circle cx="4.5" cy="11.5" r="2" fill="none" stroke="currentColor" stroke-width="1.4" />
        <circle cx="11.5" cy="11.5" r="2" fill="none" stroke="currentColor" stroke-width="1.4" />
        <path d="M5.9 10 12 2.5M10.1 10 4 2.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" />
      </svg>
      Remove atoms
    </button>
    {#if params.removed.length}
      <button class="btn quiet" type="button" onclick={() => update({ removed: [] })}>Put {params.removed.length} back</button>
    {/if}
  {:else if tab === 'field' && params.field !== 0}
    <span class="row-label">Flux per {ribbon ? 'hexagon' : 'square'} <span class="figure">{fmtFlux(flux)}</span> h/e</span>
  {:else if tab === 'disorder'}
    {#if randomised}
      <button class="btn" type="button" title="Draw the random atoms and energies again" onclick={() => update({ seed: (params.seed * 7919 + 13) % 100000 })}>New sample</button>
    {:else if measure.samples > 1}
      <span class="row-label">Add disorder, vacancies or roughness to vary the samples.</span>
    {/if}
  {/if}
  <span class="history">
    <button class="btn quiet" type="button" disabled={!canUndo} title="Undo (Ctrl+Z)" onclick={onundo}>Undo</button>
    <button class="btn quiet" type="button" disabled={!canReset} title="Back to this device's starting settings" onclick={onreset}>Reset</button>
  </span>
</div>

<style>
  .stack {
    display: grid;
    grid-column: 1 / -1;
  }
  .stack > .panel {
    grid-area: 1 / 1;
  }
  .panel.off {
    visibility: hidden;
    opacity: 0;
    animation: none;
  }
  .head {
    container-type: inline-size;
    grid-column: 1 / -1;
  }
  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-md);
    padding-top: var(--space-md);
    animation: swap var(--dur-short) var(--ease-out) both;
  }
  @keyframes swap {
    from {
      opacity: 0;
      translate: 0 4px;
    }
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(169px, 1fr));
    align-items: start;
    gap: var(--space-md) 24px;
  }
  .row {
    margin-top: var(--space-md);
    min-height: 49px;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-xs);
    padding-top: var(--space-md);
    border-top: 1px solid var(--color-rule);
  }
  .row-label {
    font-size: 13px;
    color: var(--color-ink-2);
  }
  .history {
    display: flex;
    gap: var(--space-2xs);
    margin-left: auto;
    margin-right: calc(-1 * var(--space-sm));
  }
  .cut {
    display: inline-flex;
    align-items: center;
    gap: var(--space-xs);
  }
  .cut.on {
    background: var(--color-ink);
    color: var(--color-cotton);
  }
  .figure {
    margin-left: 4px;
    font-family: var(--font-outlier);
    color: var(--color-ink);
  }
  .note {
    font-size: 13px;
    color: var(--color-ink-2);
    max-width: 60ch;
  }
  /* A thumb needs the length of the slider more than the page needs to be short. */
  @media (max-width: 36rem) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--space-sm);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .panel {
      animation: none;
    }
  }
</style>
