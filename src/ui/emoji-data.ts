// Catálogo local de emojis do chat (P1.3a, seletor). Sem dependências, CDN ou requisições: só texto
// Unicode, desenhado pela fonte de emoji do sistema. Escolhidos entre os de suporte amplo (Unicode
// ≤ 13), um por grafema; tests/emoji-picker.test.ts confere que cada um passa intacto pela limpeza
// do chat (cleanChatText) e conta como 1 caractere.

export interface EmojiCategory {
  id: string;
  /** Ícone da aba. */
  icon: string;
  label: string;
  emojis: readonly string[];
}

const split = (s: string): string[] => s.trim().split(/\s+/u);

export const EMOJI_CATEGORIES: readonly EmojiCategory[] = [
  {
    id: 'carinhas', icon: '😀', label: 'Carinhas',
    emojis: split(`😀 😃 😄 😁 😆 😅 😂 🤣 🙂 🙃 😉 😊 😇 🥰 😍 🤩 😘 😗 😚 😙 😋 😛 😜 🤪 😝 🤑 🤗 🤭 🤫 🤔
      🤐 🤨 😐 😑 😶 😏 😒 🙄 😬 😌 😔 😪 🤤 😴 😷 🤒 🤕 🥵 🥶 🥴 😵 🤯 🤠 🥳 😎 🤓 🧐 😕 😟 🙁
      😮 😯 😲 😳 🥺 😦 😧 😨 😰 😥 😢 😭 😱 😖 😣 😞 😓 😩 😫 🥱 😤 😡 😠 🤬 😈 👿 💀 👻 👽 🤖 💩`),
  },
  {
    id: 'gestos', icon: '👋', label: 'Gestos e pessoas',
    emojis: split(`👋 🤚 🖐️ ✋ 🖖 👌 🤌 🤏 ✌️ 🤞 🤟 🤘 🤙 👈 👉 👆 👇 ☝️ 👍 👎 ✊ 👊 🤛 🤜 👏 🙌 👐 🤲 🙏 💪
      👀 👁️ 👅 👄 🧠 🤝 💅 🤳 🙋 🙆 🙅 🤷 🤦 💁 🙇 🧍 🚶 🏃 💃 🕺 👯 🧑‍💻 🧑‍🎤 🧑‍🍳 🧑‍🎨 👨‍👩‍👧 👍🏽 👋🏿 👏🏾`),
  },
  {
    id: 'coracoes', icon: '❤️', label: 'Corações e símbolos',
    emojis: split(`❤️ 🧡 💛 💚 💙 💜 🤎 🖤 🤍 💔 ❣️ 💕 💞 💓 💗 💖 💘 💝 ❤️‍🔥 💯 💢 💥 💫 💦 💨 🕳️ 💬 💭 💤 ✨
      ⭐ 🌟 ⚡ 🔥 ✅ ❌ ❓ ❗ ‼️ ⁉️ 💲 ♻️ 🎵 🎶 ➕ ➖ ✔️ 🆗 🆒 🆕 🔝 🔜 🏳️‍🌈 🏳️‍⚧️ 🇧🇷`),
  },
  {
    id: 'natureza', icon: '🐶', label: 'Animais e natureza',
    emojis: split(`🐶 🐱 🐭 🐹 🐰 🦊 🐻 🐼 🐨 🐯 🦁 🐮 🐷 🐸 🐵 🙈 🙉 🙊 🐔 🐧 🐦 🦜 🦉 🦋 🐝 🐞 🐢 🐍 🦎 🐙
      🐠 🐬 🐳 🦈 🐊 🦒 🐘 🦥 🐾 🌵 🌴 🌱 🌿 🍀 🍁 🌻 🌺 🌸 🌹 🌷 🌙 🌕 🌈 ☀️ ⛅ 🌧️ ⛈️ ❄️ 🌊 🌎`),
  },
  {
    id: 'comida', icon: '🍕', label: 'Comida e bebida',
    emojis: split(`🍎 🍌 🍉 🍇 🍓 🍒 🍍 🥭 🥥 🥑 🍅 🌽 🥕 🌶️ 🧄 🍞 🧀 🥚 🍳 🥓 🍔 🍟 🍕 🌭 🥪 🌮 🌯 🍝 🍜 🍣
      🍤 🍙 🍚 🍿 🧁 🍰 🎂 🍩 🍪 🍫 🍬 🍭 🍦 ☕ 🍵 🧃 🥤 🧋 🍺 🍻 🥂 🍷 🍹 🧉 🥛 🍼 🧊 🥄 🍽️ 🥢`),
  },
  {
    id: 'atividades', icon: '⚽', label: 'Atividades e festa',
    emojis: split(`⚽ 🏀 🏈 ⚾ 🎾 🏐 🏓 🏸 🥊 🛹 🛼 🏄 🏊 🚴 🧘 🏆 🥇 🎮 🕹️ 🎲 🧩 ♟️ 🎯 🎳 🎤 🎧 🎸 🥁 🎹 🎷
      🎺 🎻 🎬 🎨 📸 🎉 🎊 🎈 🎁 🎀 🎆 🎇 🧨 🎃 🎄 🎭 🎪 🎟️ 🃏`),
  },
  {
    id: 'cidade', icon: '🏙️', label: 'Cidade e objetos',
    emojis: split(`🏙️ 🌃 🌆 🌇 🌉 🏠 🏡 🏢 🏪 🏫 🏥 ⛪ 🎡 🎢 🚗 🚕 🚌 🚲 🛵 🏍️ 🚇 🚆 ✈️ 🚀 🛸 ⛵ 🗺️ 🧭 ⏰ ⌛
      📱 💻 ⌨️ 🖥️ 📺 📷 🔦 💡 🕯️ 📚 📖 ✏️ 📝 📌 📎 ✂️ 🔒 🔑 🛋️ 🛏️ 🪴 🧸 👕 👟 🧢 🕶️ 🎒 💼 💸 💎`),
  },
];

/** Todos os emojis do catálogo (para validar os "recentes" guardados no navegador). */
export const EMOJI_SET: ReadonlySet<string> = new Set(EMOJI_CATEGORIES.flatMap((c) => c.emojis));
