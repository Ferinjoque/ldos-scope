<script lang="ts">
  import { cssGradient } from '../colormap';

  interface Props {
    atoms: number;
    energies: number;
    ontour: () => void;
    onresult: () => void;
    onclose: () => void;
  }

  let { atoms, energies, ontour, onresult, onclose }: Props = $props();
  const gradient = cssGradient();
</script>

<section class="intro" aria-labelledby="intro-title">
  <div class="pitch">
    <h2 id="intro-title">See where the electrons are</h2>
    <p>
      This is a strip of graphene 3 nanometres wide with a contact at each end.
      Your browser just solved its quantum mechanics for {atoms ? atoms.toLocaleString('en') : 'about a thousand'} atoms at {energies} energies.
    </p>
    <div class="acts">
      <button class="btn primary" type="button" onclick={ontour}>Show me around</button>
      <button class="btn" type="button" onclick={onresult}>Open a Kwant result</button>
      <button class="plain" type="button" onclick={onclose}>Start exploring</button>
    </div>
  </div>
  <dl class="key">
    <div>
      <dt><span class="ramp" style:background={gradient}></span><span class="visually-hidden">Colour</span></dt>
      <dd>Darker atoms hold more electron states at the chosen energy.</dd>
    </div>
    <div>
      <dt><span class="line"></span><span class="visually-hidden">Red line</span></dt>
      <dd>The red line sets that energy. Drag it and every atom recolours.</dd>
    </div>
    <div>
      <dt>
        <svg viewBox="0 0 40 16" width="40" height="16" aria-hidden="true"><path d="M1 15h9V10h10V5.5h10V1h9" fill="none" stroke="currentColor" stroke-width="1.6" /></svg>
        <span class="visually-hidden">Stepped curve</span>
      </dt>
      <dd>The stepped curve counts the channels open for current.</dd>
    </div>
  </dl>
</section>

<style>
  /* As tall as the settings it stands in for, so the device above keeps its
     size when the two swap. */
  .intro {
    display: grid;
    grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr);
    align-items: center;
    gap: var(--space-xl);
    min-height: 254px;
    animation: in var(--dur-short) var(--ease-out) both;
  }
  @keyframes in {
    from {
      opacity: 0;
    }
  }
  h2 {
    font-size: 22px;
    font-weight: 600;
    line-height: 1.2;
    letter-spacing: -0.02em;
    text-wrap: balance;
  }
  .pitch p {
    max-width: 54ch;
    margin-top: var(--space-xs);
    font-size: 15px;
    line-height: 1.55;
    color: var(--color-ink-2);
    text-wrap: pretty;
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-xs);
    margin-top: var(--space-lg);
  }
  .plain {
    min-height: 32px;
    padding: 0 var(--space-sm);
    border: 0;
    border-radius: var(--radius-input);
    background: transparent;
    color: var(--color-ink-2);
    font-size: 13px;
    cursor: pointer;
  }
  .plain:hover {
    background: var(--color-paper-2);
  }
  .plain:focus-visible {
    outline: 2px solid var(--color-focus);
    outline-offset: 2px;
  }
  .key {
    display: grid;
    gap: var(--space-md);
    margin: 0;
  }
  .key div {
    display: grid;
    grid-template-columns: 40px minmax(0, 1fr);
    align-items: center;
    gap: var(--space-md);
  }
  dt {
    display: grid;
    align-items: center;
    color: var(--color-ink);
  }
  dd {
    margin: 0;
    max-width: 40ch;
    font-size: 13px;
    line-height: 1.45;
    color: var(--color-ink-2);
  }
  .ramp {
    height: 10px;
    border-radius: 3px;
  }
  .line {
    height: 2px;
    background: var(--color-accent-2);
  }
  @media (max-width: 60rem) {
    /* The settings sit at the bottom of a long page here, so the intro comes
       up as a sheet and leaves the device above it in view. */
    .intro {
      position: fixed;
      inset: auto var(--space-sm) var(--space-sm);
      z-index: var(--z-sticky);
      grid-template-columns: minmax(0, 1fr);
      min-height: 0;
      padding: var(--space-md);
      border-radius: var(--radius-card);
      background: var(--color-cotton);
      box-shadow: var(--edge-stock), var(--cast-stock-lift);
    }
    .key {
      display: none;
    }
    h2 {
      font-size: 19px;
    }
    .pitch p {
      font-size: 14px;
    }
    .acts {
      margin-top: var(--space-md);
    }
    .plain {
      padding: 0 var(--space-xs);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .intro {
      animation: none;
    }
  }
</style>
