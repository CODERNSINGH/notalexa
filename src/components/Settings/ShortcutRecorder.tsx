import { useState } from 'react';

const KEY_NAMES: Record<string, string> = {
  ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Enter: 'Return', Escape: 'Escape', Backspace: 'Backspace', Tab: 'Tab',
};

/** Records an Electron accelerator, e.g. "Control+Option+Space". */
export function ShortcutRecorder({ value, onChange, allowEmpty }: { value: string; onChange: (v: string) => void; allowEmpty?: boolean }) {
  const [recording, setRecording] = useState(false);
  const pretty = (acc: string) => acc
    .replace(/Command|Cmd/g, '⌘').replace(/Control|Ctrl/g, '⌃').replace(/Option|Alt/g, '⌥').replace(/Shift/g, '⇧')
    .replace(/\+/g, ' ');

  const onKeyDown = (e: React.KeyboardEvent) => {
    e.preventDefault();
    if (e.key === 'Escape') { setRecording(false); return; }
    if ((e.key === 'Backspace' || e.key === 'Delete') && allowEmpty) { onChange(''); setRecording(false); return; }
    if (['Meta', 'Control', 'Alt', 'Shift', 'Fn'].includes(e.key)) return;
    const mods = [e.ctrlKey && 'Control', e.altKey && 'Option', e.shiftKey && 'Shift', e.metaKey && 'Command'].filter(Boolean);
    if (mods.length === 0) return; // global shortcuts need a modifier
    let key = KEY_NAMES[e.key] ?? '';
    if (!key) {
      if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
      else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
      else if (/^F\d{1,2}$/.test(e.code)) key = e.code;
      else return;
    }
    onChange([...mods, key].join('+'));
    setRecording(false);
  };

  return (
    <button
      className={`shortcut ${recording ? 'recording' : ''}`}
      onClick={() => setRecording(true)}
      onBlur={() => setRecording(false)}
      onKeyDown={recording ? onKeyDown : undefined}
    >
      {recording ? 'Press keys…' : value ? pretty(value) : 'None'}
    </button>
  );
}
