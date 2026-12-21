// Global shortcuts as the Mac app keeps them ("cmd+opt+]", several comma-separated) and as macOS
// writes them (⌥⌘]). The keys are the ones mac/main.swift can register.
const KEYS = {
  BracketLeft: '[', BracketRight: ']', Period: '.', Comma: ',', Slash: '/', Semicolon: ';', Quote: "'",
  Minus: '-', Equal: '=', Backquote: '`', Backslash: '\\', Space: 'space', Enter: 'return',
};
const keyOf = (code) => KEYS[code] ?? code.match(/^Key([A-Z])$/)?.[1].toLowerCase() ?? code.match(/^Digit(\d)$/)?.[1] ?? null;
const SYMBOLS = [['ctrl', '⌃'], ['opt', '⌥'], ['shift', '⇧'], ['cmd', '⌘']];
const NAMES = { space: 'Space', return: 'Return' };

export function hotkeyLabel(specs) {
  return specs.split(',').map((spec) => {
    const parts = spec.trim().toLowerCase().split('+').map((p) => (p === 'alt' ? 'opt' : p));
    const key = parts.at(-1);
    return SYMBOLS.filter(([m]) => parts.includes(m)).map(([, s]) => s).join('') + (NAMES[key] ?? key.toUpperCase());
  }).join(' or ');
}

// A keydown as a shortcut: e.code is the key where it sits, so ⌥ changing the character does not matter.
export function hotkeyFromEvent({ code, metaKey, altKey, ctrlKey, shiftKey }) {
  const key = keyOf(code);
  if (!key || !(metaKey || altKey || ctrlKey)) return null;
  return [metaKey && 'cmd', ctrlKey && 'ctrl', altKey && 'opt', shiftKey && 'shift', key].filter(Boolean).join('+');
}
