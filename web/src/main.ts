import { mount } from 'svelte';
import './styles/app.css';
import App from './App.svelte';

mount(App, { target: document.getElementById('app')! });

// Offline support, in production builds only so development never serves stale files.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
