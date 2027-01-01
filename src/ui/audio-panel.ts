import { type AudioMixer, type AudioStatus, type Volume } from '../audio/mixer';
import './audio-panel.css';

const CONTROLS: [Volume, string][] = [
  ['master', 'Volume geral'], ['music', 'Música'], ['ambience', 'Ambiência'], ['effects', 'Efeitos'],
];
const STATUS: Record<AudioStatus, string> = {
  off: 'Áudio desligado',
  loading: 'Carregando áudio…',
  playing: 'Áudio ligado',
  interrupted: 'Áudio interrompido',
  error: 'Áudio indisponível',
};

function button(text: string): HTMLButtonElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.textContent = text;
  return el;
}

export function mountAudioPanel(mixer: AudioMixer, release: () => void) {
  const root = document.createElement('div');
  root.className = 'vz-audio';
  const toggle = button('Áudio');
  toggle.className = 'vz-audio-toggle';
  toggle.setAttribute('aria-controls', 'vz-audio-panel');
  const indicator = document.createElement('span');
  indicator.setAttribute('aria-hidden', 'true');
  toggle.prepend(indicator);

  const panel = document.createElement('section');
  panel.id = 'vz-audio-panel';
  panel.setAttribute('aria-label', 'Controles de áudio');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const actions = document.createElement('div');
  actions.className = 'vz-audio-actions';
  const play = button('Ativar');
  const stop = button('Desligar');
  const mute = button('Silenciar');
  actions.append(play, stop, mute);
  panel.append(status, actions);

  const sliders = new Map<Volume, HTMLInputElement>();
  for (const [channel, title] of CONTROLS) {
    const label = document.createElement('label');
    label.textContent = title;
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.disabled = channel !== 'master' && !mixer.available(channel);
    slider.addEventListener('input', () => mixer.setVolume(channel, slider.valueAsNumber));
    if (slider.disabled) {
      const unavailable = document.createElement('small');
      unavailable.textContent = 'Sem estação disponível';
      label.append(unavailable);
    }
    label.append(slider);
    panel.append(label);
    sliders.set(channel, slider);
  }
  root.append(toggle, panel);
  document.body.append(root);

  function setOpen(open: boolean): void {
    if (!open && panel.contains(document.activeElement)) toggle.focus();
    panel.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
  }
  setOpen(false);

  toggle.addEventListener('click', () => setOpen(panel.hidden === true));
  play.addEventListener('click', () => {
    // O botão ficará oculto durante a carga. Conserva um alvo de foco para o teclado.
    stop.hidden = false;
    stop.focus();
    void mixer.activate();
  });
  stop.addEventListener('click', () => {
    play.hidden = false;
    play.focus();
    mixer.pause();
  });
  mute.addEventListener('click', () => mixer.setMuted(!mixer.state.preferences.muted));
  root.addEventListener('focusin', release);
  root.addEventListener('keydown', (event) => {
    event.stopPropagation(); // setas nativas dos sliders; nenhuma tecla vira movimento/chat.
    if (event.key === 'Escape' && !panel.hidden) {
      event.preventDefault();
      setOpen(false);
    }
  });

  const unsubscribe = mixer.subscribe(() => {
    const { status: mode, preferences, failed } = mixer.state;
    const muted = preferences.muted || preferences.master === 0;
    const statusText = `${STATUS[mode]}${muted ? ' · sem som' : ''}${failed.length && mode === 'playing' ? ' · alguns sons indisponíveis' : ''}`;
    if (status.textContent !== statusText) status.textContent = statusText;
    root.dataset.state = mode;
    root.toggleAttribute('data-muted', muted);
    toggle.setAttribute('aria-label', `Áudio · ${statusText.replace(/^Áudio /, '')}`);
    play.textContent = mode === 'interrupted' ? 'Retomar' : mode === 'error' ? 'Tentar novamente' : 'Ativar';
    play.hidden = mode === 'loading' || mode === 'playing';
    if ((mode === 'off' || mode === 'error') && document.activeElement === stop) play.focus();
    stop.hidden = mode === 'off' || mode === 'error';
    mute.setAttribute('aria-pressed', String(preferences.muted));
    for (const [channel, slider] of sliders) slider.value = String(preferences[channel]);
  });

  return { root, close: () => setOpen(false), destroy: () => { unsubscribe(); root.remove(); } };
}
