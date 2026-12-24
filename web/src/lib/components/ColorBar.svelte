<script lang="ts">
  import { cssGradient } from '../colormap';

  interface Props {
    max: number;
    name?: string;
    /** Some values lie beyond the end of the scale. */
    over?: boolean;
  }

  let { max, name = 'LDOS, states/eV', over = false }: Props = $props();
  const gradient = cssGradient();
  const fmt = (v: number) => (v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toFixed(2));
</script>

<div class="bar" role="img" aria-label={`Colour scale for ${name}, 0 to ${fmt(max)}${over ? ' and above' : ''}, paper to coral to ink`}>
  <span class="name">{name}</span>
  <span class="ramp" style:background={gradient}></span>
  <span class="ticks">
    <span>0</span>
    <span>{fmt(max / 2)}</span>
    <span title={over ? 'The darkest atoms go beyond this value' : undefined}>{over ? '≥ ' : ''}{fmt(max)}</span>
  </span>
</div>

<style>
  .bar {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    grid-template-rows: auto auto;
    column-gap: var(--space-sm);
    row-gap: 2px;
    align-items: center;
    width: min(100%, 300px);
  }
  .name {
    grid-row: 1 / span 2;
    font-size: 12px;
    color: var(--color-muted);
    white-space: nowrap;
  }
  .ramp {
    height: 10px;
    border-radius: 3px;
    box-shadow: inset 0 0 0 1px oklch(var(--shade) / 0.18);
  }
  .ticks {
    display: flex;
    justify-content: space-between;
    font-family: var(--font-outlier);
    font-size: 11px;
    color: var(--color-muted);
    font-variant-numeric: tabular-nums;
  }
</style>
