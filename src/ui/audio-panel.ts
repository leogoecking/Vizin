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

function wireRadioGroup(list: HTMLElement, buttons: HTMLButtonElement[], select: (el: HTMLButtonElement) => void): void {
  list.addEventListener('keydown', (event) => {
    const dir = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!dir) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current === -1) return;
    event.preventDefault();
    const nextBtn = buttons[(current + dir + buttons.length) % buttons.length];
    nextBtn.focus();
    select(nextBtn);
  });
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

  let stationLofi: HTMLButtonElement | null = null;
  let stationOff: HTMLButtonElement | null = null;
  let trackLabel: HTMLParagraphElement | null = null;
  let nextBtn: HTMLButtonElement | null = null;
  if (mixer.available('music')) {
    const fieldset = document.createElement('fieldset');
    fieldset.className = 'vz-audio-radio';
    const legend = document.createElement('legend');
    legend.textContent = 'Rádio';
    const stationGroup = document.createElement('div');
    stationGroup.className = 'vz-audio-radio-station';
    stationGroup.setAttribute('role', 'radiogroup');
    stationGroup.setAttribute('aria-label', 'Estação de rádio');

    stationLofi = button('Lo-fi da Resenha');
    stationLofi.setAttribute('role', 'radio');
    stationLofi.dataset.station = 'lofi';
    stationLofi.addEventListener('click', () => { void mixer.setMusicEnabled(true); });

    stationOff = button('Desligada');
    stationOff.setAttribute('role', 'radio');
    stationOff.dataset.station = 'off';
    stationOff.addEventListener('click', () => { void mixer.setMusicEnabled(false); });

    stationGroup.append(stationLofi, stationOff);
    wireRadioGroup(stationGroup, [stationLofi, stationOff], (el) => {
      void mixer.setMusicEnabled(el.dataset.station === 'lofi');
    });

    const nowRow = document.createElement('div');
    nowRow.className = 'vz-audio-radio-now';
    trackLabel = document.createElement('p');
    trackLabel.className = 'vz-audio-track';

    nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'vz-audio-next';
    nextBtn.setAttribute('aria-label', 'Próxima faixa');
    const nextIcon = document.createElement('span');
    nextIcon.setAttribute('aria-hidden', 'true');
    nextIcon.textContent = ' ⏭';
    nextBtn.append('Próxima', nextIcon);
    nextBtn.addEventListener('click', () => { void mixer.nextTrack(); });

    nowRow.append(trackLabel, nextBtn);
    fieldset.append(legend, stationGroup, nowRow);
    panel.append(fieldset);
  }

  const ambienceButtons = new Map<string, HTMLButtonElement>();
  const tracks = mixer.ambiences;
  if (tracks.length > 0) {
    const fieldset = document.createElement('fieldset');
    fieldset.className = 'vz-audio-ambience';
    const legend = document.createElement('legend');
    legend.textContent = 'Ambiente';
    const list = document.createElement('div');
    list.className = 'vz-audio-ambience-list';
    list.setAttribute('role', 'radiogroup');
    list.setAttribute('aria-label', 'Ambiente');

    const ordered: HTMLButtonElement[] = [];
    for (const track of tracks) {
      const opt = button(track.label);
      opt.setAttribute('role', 'radio');
      opt.dataset.ambience = track.id;
      opt.addEventListener('click', () => {
        void mixer.selectAmbience(track.id);
      });
      list.append(opt);
      ambienceButtons.set(track.id, opt);
      ordered.push(opt);
    }

    const noneBtn = button('Sem ambiente');
    noneBtn.className = 'vz-audio-ambience-off';
    noneBtn.setAttribute('role', 'radio');
    noneBtn.dataset.ambience = '';
    noneBtn.addEventListener('click', () => {
      void mixer.selectAmbience('');
    });
    list.append(noneBtn);
    ambienceButtons.set('', noneBtn);
    ordered.push(noneBtn);

    wireRadioGroup(list, ordered, (el) => {
      void mixer.selectAmbience(el.dataset.ambience ?? '');
    });

    fieldset.append(legend, list);
    panel.append(fieldset);
  }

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
      unavailable.textContent = 'Indisponível';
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
    event.stopPropagation(); // setas nativas dos sliders e seletores; nenhuma tecla vira movimento/chat.
    if (event.key === 'Escape' && !panel.hidden) {
      event.preventDefault();
      setOpen(false);
    }
  });

  const unsubscribe = mixer.subscribe(() => {
    const { status: mode, preferences, failed, currentTrack } = mixer.state;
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

    if (stationLofi && stationOff && trackLabel && nextBtn) {
      stationLofi.setAttribute('aria-checked', String(preferences.musicEnabled));
      stationLofi.tabIndex = preferences.musicEnabled ? 0 : -1;
      stationOff.setAttribute('aria-checked', String(!preferences.musicEnabled));
      stationOff.tabIndex = preferences.musicEnabled ? -1 : 0;
      const trackText = preferences.musicEnabled && currentTrack
        ? `${currentTrack.title} — ${currentTrack.artist}`
        : 'Estação desligada';
      if (trackLabel.textContent !== trackText) {
        trackLabel.textContent = trackText;
        trackLabel.title = trackText;
      }
      nextBtn.disabled = !preferences.musicEnabled;
    }

    for (const [id, opt] of ambienceButtons) {
      const selected = preferences.ambienceId === id;
      opt.setAttribute('aria-checked', String(selected));
      opt.tabIndex = selected ? 0 : -1;
    }
    for (const [channel, slider] of sliders) slider.value = String(preferences[channel]);
  });

  return { root, close: () => setOpen(false), destroy: () => { unsubscribe(); root.remove(); } };
}
