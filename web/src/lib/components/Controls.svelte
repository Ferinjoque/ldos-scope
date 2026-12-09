<script lang="ts">
  import Tabs from './Tabs.svelte';
  import ParamSlider from './ParamSlider.svelte';
  import {
    PRESETS, GATE, GATE_LENGTH, DISORDER, VACANCIES, NNN, ROUGHNESS, FIELD, TEMPERATURE, BIAS, SAMPLES,
    MEASURE_DEFAULTS, fluxPerPlaquette, type Measure, type Params,
  } from '../device';

  type Tab = 'shape' | 'potential' | 'measure';

  interface Props {
    params: Params;
    measure: Measure;
    tab: Tab;
    importing: boolean;
    importNote: string;
    ontab: (t: Tab) => void;
    preview: (patch: Partial<Params>) => void;
    update: (patch: Partial<Params>) => void;
    setMeasure: (patch: Partial<Measure>) => void;
    onimport: (file: File) => void;
  }

  let { params, measure, tab, importing, importNote, ontab, preview, update, setMeasure, onimport }: Props = $props();

  const preset = $derived(PRESETS[params.kind]);
  const base = $derived(preset.defaults);
  const ribbon = $derived(params.kind !== 'wire');
  const flux = $derived(fluxPerPlaquette(params));
  const randomised = $derived(params.disorder > 0 || params.vacancies > 0 || params.roughness > 0);

  const counts = $derived({
    shape: [params.width !== base.width, params.height !== base.height, params.length !== base.length, params.roughness > 0, params.nnn !== 0, params.removed.length > 0].filter(Boolean).length,
    potential: [params.gate !== 0, params.disorder > 0, params.vacancies > 0, params.field !== 0].filter(Boolean).length,
    measure: [measure.temperature !== MEASURE_DEFAULTS.temperature, measure.bias !== MEASURE_DEFAULTS.bias, measure.samples > 1].filter(Boolean).length,
  });

  const tabs = $derived([
    { value: 'shape' as const, label: 'Shape', count: counts.shape },
    { value: 'potential' as const, label: 'Potential', count: counts.potential },
    { value: 'measure' as const, label: 'Measure', count: counts.measure },
  ]);

  let file: HTMLInputElement | undefined = $state();
  const fmtFlux = (f: number) => (f === 0 ? '0' : `${f < 0 ? '−' : ''}${Math.abs(f).toFixed(4)}`);
</script>

<div class="head">
  <Tabs label="Settings" idPrefix="ctl" {tabs} value={tab} onchange={ontab} />
</div>

<!-- All three panels share one grid cell, so the card is as tall as the
     tallest panel and nothing below or beside it moves when the tab changes. -->
<div class="stack">
  <div class="panel" class:off={tab !== 'shape'} inert={tab !== 'shape'} role="tabpanel" id="ctl-panel-shape" aria-labelledby="ctl-tab-shape">
    <div class="grid">
      <ParamSlider id="width" label={preset.widthLabel} range={preset.width} value={params.width} onlive={(v) => preview({ width: v })} oncommit={(v) => update({ width: v })} />
      {#if preset.height}
        <ParamSlider id="height" label="Height, atoms" range={preset.height} value={params.height} onlive={(v) => preview({ height: v })} oncommit={(v) => update({ height: v })} />
      {/if}
      <ParamSlider id="length" label="Length, cells" range={preset.length} value={params.length} onlive={(v) => preview({ length: v })} oncommit={(v) => update({ length: v })} />
      <ParamSlider
        id="roughness"
        label={ribbon ? 'Edge roughness' : 'Surface roughness'}
        unit="%"
        range={ROUGHNESS}
        value={params.roughness}
        hint={ribbon ? 'Share of edge atoms removed at random. The leads stay clean.' : 'Share of surface atoms removed at random. The leads stay clean.'}
        onlive={(v) => preview({ roughness: v })}
        oncommit={(v) => update({ roughness: v })}
      />
      <ParamSlider
        id="nnn"
        label="Second-neighbour hopping t′"
        unit="eV"
        digits={2}
        range={NNN}
        value={params.nnn}
        hint="Hopping to second neighbours. It breaks the symmetry between electrons and holes."
        onlive={(v) => preview({ nnn: v })}
        oncommit={(v) => update({ nnn: v })}
      />
    </div>
    <div class="row">
      {#if params.removed.length}
        <span class="row-label">Atoms removed by hand <span class="figure">{params.removed.length}</span></span>
        <button class="btn" type="button" onclick={() => update({ removed: [] })}>Put them back</button>
      {:else}
        <span class="row-label muted">Pick the scissors over the device to remove atoms by hand.</span>
      {/if}
      {#if ribbon}
        <input bind:this={file} class="visually-hidden" type="file" accept=".xyz,text/plain" tabindex="-1"
          onchange={(ev) => {
            const f = ev.currentTarget.files?.[0];
            if (f) onimport(f);
            ev.currentTarget.value = '';
          }} />
        <button class="btn" type="button" disabled={importing} onclick={() => file?.click()}>
          {importing ? 'Reading…' : 'Import xyz'}
        </button>
      {/if}
    </div>
    {#if importNote}<p class="note" role="status">{importNote}</p>{/if}
  </div>
  <div class="panel" class:off={tab !== 'potential'} inert={tab !== 'potential'} role="tabpanel" id="ctl-panel-potential" aria-labelledby="ctl-tab-potential">
    <div class="grid">
      <ParamSlider id="gate" label="Gate" unit="eV" digits={2} range={GATE} value={params.gate} hint="Barrier height in the middle of the device. 0 for none." onlive={(v) => preview({ gate: v })} oncommit={(v) => update({ gate: v })} />
      <ParamSlider id="gate-length" label="Gate length" unit="of device" digits={2} range={GATE_LENGTH} value={params.gateLength} onlive={(v) => preview({ gateLength: v })} oncommit={(v) => update({ gateLength: v })} />
      <ParamSlider id="disorder" label="Disorder W" unit="eV" digits={2} range={DISORDER} value={params.disorder} hint="Onsite energies drawn from −W/2 to W/2." onlive={(v) => preview({ disorder: v })} oncommit={(v) => update({ disorder: v })} />
      <ParamSlider id="vacancies" label="Vacancies" unit="%" digits={1} range={VACANCIES} value={params.vacancies} onlive={(v) => preview({ vacancies: v })} oncommit={(v) => update({ vacancies: v })} />
      <ParamSlider
        id="field"
        label="Magnetic field"
        unit="T"
        range={FIELD}
        value={params.field}
        hint="Perpendicular to the device. Nanometre-wide ribbons need hundreds of tesla before Landau levels fit across them."
        onlive={(v) => preview({ field: v })}
        oncommit={(v) => update({ field: v })}
      />
    </div>
    <div class="row">
      <span class="row-label">
        Disorder sample <span class="figure">{params.seed}</span>
        {#if params.field !== 0}<span class="aside">Flux per {ribbon ? 'hexagon' : 'square'} <span class="figure">{fmtFlux(flux)}</span> h/e</span>{/if}
      </span>
      <button
        class="btn"
        type="button"
        disabled={!randomised}
        title={randomised ? undefined : 'Add disorder, vacancies or roughness first'}
        onclick={() => update({ seed: (params.seed * 7919 + 13) % 100000 })}
      >New sample</button>
    </div>
  </div>
  <div class="panel" class:off={tab !== 'measure'} inert={tab !== 'measure'} role="tabpanel" id="ctl-panel-measure" aria-labelledby="ctl-tab-measure">
    <div class="grid">
      <ParamSlider id="temperature" label="Temperature" unit="K" range={TEMPERATURE} value={measure.temperature} hint="Smears T(E) over a few kT around the Fermi energy at the cursor." onlive={(v) => setMeasure({ temperature: v })} oncommit={(v) => setMeasure({ temperature: v })} />
      <ParamSlider id="bias" label="Bias" unit="V" digits={2} range={BIAS} value={measure.bias} hint="Splits the lead Fermi levels by eV around the cursor. The current uses the zero-bias T(E)." onlive={(v) => setMeasure({ bias: v })} oncommit={(v) => setMeasure({ bias: v })} />
      <ParamSlider
        id="samples"
        label="Average over samples"
        range={SAMPLES}
        value={measure.samples}
        hint="Solves T(E) for this many disorder samples and shows the mean and spread. 1 for a single sample."
        oncommit={(v) => setMeasure({ samples: v })}
      />
    </div>
    {#if measure.samples > 1 && !randomised}
      <p class="note">Every sample is the same until the device has disorder, vacancies or roughness.</p>
    {/if}
  </div>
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
    grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
    align-items: start;
    gap: var(--space-md) var(--space-xl);
  }
  /* The action row sits on the card's bottom edge on every tab. */
  .row {
    margin-top: auto;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-sm) var(--space-md);
    padding-top: var(--space-md);
    border-top: 1px solid var(--color-rule);
  }
  .row-label {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: var(--space-2xs) var(--space-md);
    margin-right: auto;
    font-size: 14px;
    color: var(--color-ink-2);
  }
  .row-label.muted {
    font-size: 13px;
    color: var(--color-muted);
  }
  .aside {
    font-size: 13px;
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
  @media (prefers-reduced-motion: reduce) {
    .panel {
      animation: none;
    }
  }
</style>
